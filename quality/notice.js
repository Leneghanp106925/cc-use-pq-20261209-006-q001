import { ensure, identifier, text, getStyle, amount, getCheck } from './catalog.js';
import { reportKey, normalizeReport, receiveReport, reportReference, resultOf } from './reports.js';
import { releaseStatus } from './review.js';

// 质量通告：针对“曾被正式处置/真实交接采用、后被供应商声明作废”的某一版报告，
// 冻结作废引用，核算影响范围，并登记门店收悉与待处理清单。
// 处置单与交接单只追加、不改写，因此影响核对始终基于档案中的原始引用。

export function noticeVoidKey(voided) {
  return [voided.target, voided.lot, voided.code, voided.revision, voided.document].join('/');
}

export function requireNotice(data, id) {
  identifier(id, '通告编号');
  const notice = data.notices?.[id];
  ensure(notice, 'notice', '质量通告不存在', 404);
  return notice;
}

export function findNoticeByVoid(data, voided) {
  const key = noticeVoidKey(voided);
  return Object.values(data.notices ?? {}).find(notice => noticeVoidKey(notice.voided) === key) ?? null;
}

function optionalNote(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  return text(value, '办理说明', 240);
}

function nextNoticeId(notices) {
  const highest = Object.values(notices).reduce((max, notice) => {
    const match = /^QN-(\d+)$/.exec(notice.id);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  return 'QN-' + String(highest + 1).padStart(3, '0');
}

function matchesVoid(reference, voided) {
  return !!reference && ['target', 'lot', 'code', 'revision', 'document']
    .every(key => reference[key] === voided[key]);
}

function shippedQuantity(batch) {
  return batch.movements.reduce((sum, move) => sum + move.quantity, 0);
}

export function noticeImpact(data, notice) {
  const decisions = [];
  const shipments = [];
  const affected = new Set();
  const batches = Object.values(data.batches).sort((a, b) => a.id.localeCompare(b.id));

  for (const batch of batches) {
    for (const decision of batch.decisions) {
      const matched = decision.requirements
        .filter(item => matchesVoid(item.reference, notice.voided))
        .map(item => ({
          role: item.role, target: item.target, lot: item.lot, code: item.code,
          revision: item.reference?.revision ?? null, document: item.reference?.document ?? null,
        }));
      if (matched.length) {
        affected.add(batch.id);
        decisions.push({
          batch: batch.id, style: getStyle(batch.style).title, version: decision.version,
          outcome: decision.outcome, actor: decision.actor, timestamp: decision.timestamp,
          note: decision.note, matched,
        });
      }
    }
    for (const move of batch.movements) {
      const decision = batch.decisions.find(item => item.version === move.decision);
      const adopted = decision?.requirements.some(item => matchesVoid(item.reference, notice.voided));
      if (adopted) {
        affected.add(batch.id);
        shipments.push({
          batch: batch.id, style: getStyle(batch.style).title,
          reference: move.reference, destination: move.destination, quantity: move.quantity,
          timestamp: move.timestamp, actor: move.actor, decision: move.decision,
          decisionOutcome: decision?.outcome ?? null,
        });
      }
    }
  }

  const storeMap = new Map();
  for (const move of shipments) {
    if (!storeMap.has(move.destination)) {
      storeMap.set(move.destination, {
        destination: move.destination, quantity: 0, shipmentCount: 0,
        shipments: [], batches: new Set(),
      });
    }
    const group = storeMap.get(move.destination);
    group.quantity += move.quantity;
    group.shipmentCount += 1;
    group.shipments.push(move);
    group.batches.add(move.batch);
  }
  const stores = [...storeMap.values()]
    .map(group => {
      const receipt = notice.receipts?.[group.destination] ?? null;
      return {
        destination: group.destination, quantity: group.quantity, shipmentCount: group.shipmentCount,
        shipments: group.shipments, batches: [...group.batches].sort(),
        receipt, acknowledged: Boolean(receipt?.acknowledged),
      };
    })
    .sort((a, b) => a.destination.localeCompare(b.destination, 'zh-Hans-CN'));

  const batchViews = [...affected].sort().map(id => {
    const batch = data.batches[id];
    const totalShipped = shippedQuantity(batch);
    const voidShipments = shipments.filter(move => move.batch === id);
    const usesVoidDecisions = new Set(
      decisions.filter(row => row.batch === id).map(row => row.version));
    return {
      id, style: getStyle(batch.style).title, quantity: batch.quantity,
      manufactured: batch.manufactured,
      initial: batch.quantity, shipped: totalShipped, remaining: batch.quantity - totalShipped,
      voidShipmentQuantity: voidShipments.reduce((sum, move) => sum + move.quantity, 0),
      voidShipmentCount: voidShipments.length,
      group: voidShipments.length > 0 ? 'handed' : 'warehouse',
      release: releaseStatus(data, batch).status,
      decisions: batch.decisions.map(decision => ({
        version: decision.version, outcome: decision.outcome, timestamp: decision.timestamp,
        note: decision.note, usesVoided: usesVoidDecisions.has(decision.version),
      })),
      shipments: batch.movements.map(move => ({ ...move,
        adoptedVoided: batch.decisions.find(d => d.version === move.decision)
          ?.requirements.some(item => matchesVoid(item.reference, notice.voided)) ?? false })),
    };
  });

  const handedBatches = batchViews.filter(batch => batch.group === 'handed');
  const warehouseBatches = batchViews.filter(batch => batch.group === 'warehouse');
  const pendingStores = stores.filter(store => !store.acknowledged);
  const pendingQuantity = pendingStores.reduce((sum, store) => sum + store.quantity, 0);
  const warehouseQuantity = warehouseBatches.reduce((sum, batch) => sum + batch.remaining, 0);

  return {
    decisions, shipments, stores, batches: batchViews,
    handedBatches, warehouseBatches,
    pending: {
      stores: pendingStores, storeCount: pendingStores.length, quantity: pendingQuantity,
      warehouseBatches: warehouseBatches.map(batch => ({
        batch: batch.id, style: batch.style, remaining: batch.remaining, release: batch.release,
      })),
      warehouseQuantity,
    },
    totals: {
      decisionCount: decisions.length, shipmentCount: shipments.length,
      batchCount: batchViews.length, handedBatchCount: handedBatches.length,
      warehouseBatchCount: warehouseBatches.length,
      storeCount: stores.length, acknowledgedCount: stores.length - pendingStores.length,
      handedQuantity: shipments.reduce((sum, move) => sum + move.quantity, 0),
      warehouseQuantity,
      pendingStoreCount: pendingStores.length, pendingQuantity,
    },
  };
}

export function noticeView(data, notice) {
  return { ...structuredClone(notice), impact: noticeImpact(data, notice) };
}

export function listNotices(data) {
  return Object.values(data.notices ?? {})
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(notice => {
      const view = noticeView(data, notice);
      return {
        id: notice.id, createdAt: notice.createdAt, actor: notice.actor, reason: notice.reason,
        voided: notice.voided, replacement: notice.replacement,
        totals: view.impact.totals,
      };
    });
}

export function createNotice(data, body, time) {
  const reason = text(body.reason, '作废说明', 240);
  const input = body.voided;
  ensure(input && typeof input === 'object', 'voided', '须指定被声明作废的报告');
  const code = input.code;
  const check = getCheck(code);
  const voided = {
    target: input.target, lot: identifier(input.lot, '样品'), code,
    revision: amount(input.revision, '作废版本', 1, 10000),
    document: identifier(input.document, '报告号'),
  };
  ensure(voided.target === check.scope, 'target', '作废报告的样品层级与检测项目不符');

  const rows = data.reports[reportKey(voided.target, voided.lot, voided.code)] ?? [];
  const voidRow = rows.find(row => row.revision === voided.revision && row.document === voided.document);
  ensure(voidRow, 'void-report', '指定的作废报告版本不存在', 404);

  // 同一作废报告引用只允许一张通告：重复办理（含不同流水、重复补发）返回原通告。
  const existing = findNoticeByVoid(data, voided);
  if (existing) return { outcome: 'existing', notice: noticeView(data, existing) };

  const replacementBody = {
    ...(body.replacement ?? {}),
    target: voided.target, lot: voided.lot, code: voided.code,
  };
  const replacement = normalizeReport(data, replacementBody);
  const intake = receiveReport(data, replacement);

  const id = nextNoticeId(data.notices ?? {});
  const notice = {
    id, actor: body.actor, createdAt: time, reason,
    voided: { ...reportReference(voidRow), value: voidRow.value, unit: voidRow.unit },
    replacement: {
      ...reportReference(replacement), value: replacement.value, unit: replacement.unit,
      result: resultOf(replacement), intake: intake.outcome,
    },
    receipts: {},
  };
  data.notices ??= {};
  data.notices[id] = notice;
  return { outcome: 'created', notice: noticeView(data, notice) };
}

export function recordStoreReceipt(data, id, body, stage, time) {
  const notice = requireNotice(data, id);
  const destination = text(body.destination, '门店/交接方', 100);
  const impact = noticeImpact(data, notice);
  ensure(impact.stores.some(store => store.destination === destination),
    'notice-store', '该交接方不在本通告采用作废报告的交接清单中', 400);
  const note = optionalNote(body.note);
  const record = notice.receipts[destination] ?? { delivered: null, acknowledged: null };
  const entry = { actor: body.actor, timestamp: time, note };
  if (stage === 'delivered') record.delivered = entry;
  else record.acknowledged = entry;
  notice.receipts[destination] = record;
  return noticeView(data, notice);
}

function tsvCell(value) {
  const raw = String(value ?? '').replace(/[\t\r\n]/g, ' ');
  return /^[=+@-]/.test(raw) ? "'" + raw : raw;
}

export function noticeExport(view) {
  const notice = view;
  const header = ['通告号', '物料批', '检验项目', '作废版本', '核对类型', '成衣批',
    '处置版/交接单', '门店/交接方', '数量(件)', '状态', '时间', '说明'];
  const rows = [header];
  for (const decision of view.impact.decisions) {
    for (const match of decision.matched) {
      rows.push([notice.id, match.lot, match.code, 'v' + match.revision, '正式处置',
        decision.batch, '处置 v' + decision.version, '', '',
        decision.outcome === 'released' ? '已放行' : '暂扣', decision.timestamp, decision.note]);
    }
  }
  for (const move of view.impact.shipments) {
    const receipt = view.impact.stores.find(store => store.destination === move.destination);
    const state = receipt?.acknowledged ? '门店已收悉' : receipt?.receipt?.delivered ? '已送达待响应' : '待响应';
    rows.push([notice.id, notice.voided.lot, notice.voided.code, 'v' + notice.voided.revision,
      '真实交接', move.batch, move.reference, move.destination, move.quantity, state,
      move.timestamp, '依据处置 v' + move.decision]);
  }
  return rows.map(row => row.map(tsvCell).join('\t')).join('\n') + '\n';
}
