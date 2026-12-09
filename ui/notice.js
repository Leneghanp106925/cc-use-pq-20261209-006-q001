import { el, field, input, panel, table, label, submit, errorBox, details } from './widgets.js';
import { action, request } from './router.js';

const ACTORS = { wei: '魏工 · 检验员', han: '韩工 · 放行主管', lin: '林工 · 仓储' };
const actorName = actor => ACTORS[actor] ?? actor;

function noticeList(context) {
  return request('/api/notices').then(notices => {
    if (!context.current()) return;
    const rows = notices.map(notice => [
      action(notice.id, 'notice', notice.id, context),
      notice.voided.lot + ' · ' + notice.voided.code + ' v' + notice.voided.revision,
      'v' + notice.replacement.revision + ' · ' + notice.replacement.value + ' ' + notice.replacement.unit,
      notice.totals.decisionCount + ' 处置 / ' + notice.totals.shipmentCount + ' 交接',
      notice.totals.storeCount + ' 门店（' + notice.totals.acknowledgedCount + ' 已收悉）',
      notice.totals.pendingStoreCount
        ? el('span', { class: 'status pending' },
          '待响应 ' + notice.totals.pendingStoreCount + ' 家 · ' + notice.totals.pendingQuantity + ' 件')
        : el('span', { class: 'status acknowledged' }, '门店均已收悉'),
      action('办理', 'notice', notice.id, context),
    ]);
    const body = notices.length
      ? table(['通告号', '作废报告', '新版结果', '影响核对', '门店收悉', '待处理', '进入'], rows,
        '同一作废报告只产生一张通告')
      : el('div', {},
        el('p', {}, '尚未登记质量通告。'),
        el('p', {}, '在成衣检验页的应检项目中，对已收录报告点击“通告作废”，即可连同供应商新版结果签发通告。'),
        action('去批次队列', 'queue', '', context));
    context.root.replaceChildren(
      el('div', { class: 'page-title' },
        el('h2', {}, '质量通告台'),
        action('返回批次总览', 'queue', '', context)),
      el('p', { class: 'caption' },
        '供应商声明某版来料报告作废后，在此核对曾采用该报告的正式处置与真实交接，并登记门店收悉。'),
      panel('质量通告', body),
    );
  });
}

function storePanel(context, view) {
  const { impact } = view;
  const rows = impact.stores.map(store => {
    const ack = store.receipt?.acknowledged;
    const delivered = store.receipt?.delivered;
    const stateCell = ack
      ? el('div', {}, label('acknowledged'),
        el('p', { class: 'caption' }, actorName(ack.actor) + ' · ' + ack.timestamp),
        ack.note ? el('p', { class: 'caption' }, '收悉说明：' + ack.note) : null)
      : el('div', {}, label('pending'),
        delivered ? el('p', { class: 'caption' }, '已于 ' + delivered.timestamp + ' 送达')
          : el('p', { class: 'caption' }, '尚未登记送达'));
    if (ack) {
      return [store.destination, store.shipments.map(move => move.reference).join('、'),
        String(store.quantity), stateCell, el('span', { class: 'caption' }, '已办结')];
    }
    const note = input('收悉说明 · ' + store.destination, { maxlength: 240, placeholder: '门店确认内容（可选）' });
    const output = errorBox();
    const send = submit('登记收悉', output, () => [
      '/api/notices/' + encodeURIComponent(view.id) + '/ack',
      { actor: 'han', destination: store.destination, note: note.value },
      () => context.current() && context.refresh(),
    ]);
    return [store.destination,
      el('div', { class: 'ship-refs' }, store.shipments.map(move =>
        el('p', { class: 'caption' }, move.reference + ' · ' + move.batch + ' · ' + move.quantity + ' 件'))),
      String(store.quantity), stateCell,
      el('div', { class: 'ack-form' }, field('门店收悉说明', note), send, output)];
  });
  return panel('门店响应与待处理清单',
    el('p', {}, '待响应 ' + impact.pending.storeCount + ' 家 · ' + impact.pending.quantity +
      ' 件涉事原货物；已收悉记录与原交接单始终可查。'),
    table(['门店 / 交接方', '涉及交接单', '数量（件）', '收悉状态', '办理'], rows, '按真实交接的交接方归集'));
}

function detail(context, view) {
  const { impact } = view;
  const decisionRows = impact.decisions.map(decision => [
    action(decision.batch, 'inspection', decision.batch, context),
    'v' + decision.version, label(decision.outcome), decision.timestamp, decision.note,
    el('span', {}, decision.matched.map(match =>
      match.lot + ' / ' + match.code + ' v' + match.revision).join('；')),
  ]);
  const shipmentRows = impact.shipments.map(move => [
    move.reference, action(move.batch, 'inspection', move.batch, context), move.destination,
    String(move.quantity), move.timestamp,
    el('a', { href: '/api/batches/' + encodeURIComponent(move.batch) +
      '/certificate?version=' + move.decision + '&download=1' }, '处置 v' + move.decision),
  ]);
  const warehouseRows = impact.warehouseBatches.map(batch => [
    action(batch.id, 'inspection', batch.id, context), batch.style,
    String(batch.quantity), String(batch.remaining), label(batch.release),
    action('出库档案', 'stock', batch.id, context),
  ]);
  const allBatchRows = impact.batches.map(batch => [
    action(batch.id, 'inspection', batch.id, context), batch.style,
    batch.group === 'handed' ? el('span', { class: 'status released' }, '有真实交接')
      : el('span', { class: 'status incomplete' }, '从未出货'),
    String(batch.quantity), String(batch.shipped), String(batch.remaining),
    label(batch.release),
    el('span', { class: 'caption' }, batch.decisions.map(d =>
      'v' + d.version + (d.usesVoided ? '·作废依据' : '·新版依据')).join(' / ')),
  ]);
  const metricCards = [
    ['采用作废报告的处置', impact.totals.decisionCount + ' 份', '正式处置单'],
    ['采用作废报告的交接', impact.totals.shipmentCount + ' 张', '全局交接单'],
    ['涉事门店', impact.totals.storeCount + ' 家', impact.totals.acknowledgedCount + ' 家已收悉'],
    ['待响应货物', impact.totals.pendingQuantity + ' 件', impact.totals.pendingStoreCount + ' 家门店'],
    ['从未出货在库', impact.totals.warehouseQuantity + ' 件', impact.totals.warehouseBatchCount + ' 个批次'],
  ];
  context.root.replaceChildren(
    el('div', { class: 'page-title' },
      el('h2', {}, '质量通告 ' + view.id),
      el('div', { class: 'title-actions' },
        action('通告列表', 'notice', '', context),
        el('a', { href: '/api/notices/' + encodeURIComponent(view.id) + '/export' }, '下载核对清单 TSV'),
        action('返回总览', 'queue', '', context))),
    el('div', { class: 'cards notice-cards' }, metricCards.map(([title, number, unit]) =>
      el('article', { class: 'metric' }, el('p', {}, title), el('strong', {}, number),
        el('small', {}, unit)))),
    details('通告依据（合成记录）', [
      ['办理状态', label('noticeOpen')],
      ['作废报告', view.voided.document + ' · ' + view.voided.target + '/' + view.voided.lot +
        '/' + view.voided.code + ' · v' + view.voided.revision + '（' + view.voided.value + ' ' + view.voided.unit + '）'],
      ['供应商新版结果', view.replacement.document + ' · v' + view.replacement.revision + ' · ' +
        view.replacement.value + ' ' + view.replacement.unit + ' · ' + label(view.replacement.result)],
      ['签发时间', view.createdAt + '（' + actorName(view.actor) + '）'],
      ['作废说明', view.reason],
    ]),
    panel('核对一 · 曾采用作废报告的正式处置',
      el('p', {}, '以下处置单冻结的证据引用了被作废的报告版本；原凭证不随更正重写，仍可下载。'),
      table(['成衣批', '处置版', '结果', '时间', '处置说明', '命中的作废报告'], decisionRows,
        '共 ' + impact.decisions.length + ' 份正式处置')),
    panel('核对二 · 曾采用作废报告的真实交接',
      el('p', {}, '以下出库交接单所依据的处置单采用了作废报告；交接单、交接方与数量均为真实办理记录。'),
      table(['交接单', '成衣批', '门店 / 交接方', '数量（件）', '时间', '原处置凭证'], shipmentRows,
        '共 ' + impact.shipments.length + ' 张交接单 · ' + impact.totals.handedQuantity + ' 件已交接')),
    storePanel(context, view),
    panel('核对三 · 从未出货的涉事批次（仓库留存）',
      el('p', {}, '这些批次的放行处置引用了作废报告，但没有任何出库交接；整改合格并重新放行后可恢复出库，通告影响仍保留。'),
      warehouseRows.length ? table(['成衣批', '款式', '数量', '在库', '当前处置', '库存'], warehouseRows,
        '共 ' + impact.warehouseBatches.length + ' 个批次 · ' + impact.totals.warehouseQuantity + ' 件')
        : el('p', {}, '没有从未出货的涉事批次。')),
    panel('涉事批次处置沿革',
      table(['成衣批', '款式', '交接分组', '初始', '已出', '剩余', '当前处置', '处置版次依据'], allBatchRows,
        'v1 及更早版次标注“作废依据”，整改后的新版处置标注“新版依据”')),
  );
}

export async function render(context) {
  if (!context.id) return noticeList(context);
  const view = await request('/api/notices/' + encodeURIComponent(context.id));
  if (!context.current()) return;
  detail(context, view);
}
