import { checks, registerBatch, obligations } from '../quality/catalog.js';
import { normalizeReport, receiveReport } from '../quality/reports.js';
import { inspectEvidence, registerDecision } from '../quality/review.js';
import { dispatch } from './warehouse.js';
import { empty } from './store.js';

export function makeReport(requirement, revision = 1, value = undefined) {
  const spec = checks[requirement.code];
  return {
    target: requirement.target, lot: requirement.lot, code: requirement.code,
    method: spec.method, unit: spec.unit,
    value: value ?? (spec.lower ?? 0),
    revision, document: 'LAB-' + requirement.lot + '-' + requirement.code,
    laboratory: '合成实验室', tested: '2026-12-08', note: '模拟检验数据',
  };
}

export function sample() {
  const data = empty();
  const shell = { role: 'shell', lot: 'CT-21', supplier: '云棉织造' };
  const snap = { role: 'fastener', lot: 'SN-17', supplier: '星河配件' };
  registerBatch(data, {
    id: 'G-101', style: 'romper', manufactured: '2026-12-07',
    quantity: 120, parts: [shell, snap],
  });
  registerBatch(data, {
    id: 'G-102', style: 'romper', manufactured: '2026-12-08',
    quantity: 80, parts: [shell, { ...snap, lot: 'SN-18' }],
  });
  registerBatch(data, {
    id: 'G-201', style: 'jacket', manufactured: '2026-12-08',
    quantity: 60, parts: [
      { role: 'shell', lot: 'CT-22', supplier: '云棉织造' },
      { role: 'lining', lot: 'LI-3', supplier: '青穗纺织' },
      { role: 'zip', lot: 'ZP-8', supplier: '星河配件' },
    ],
  });
  const keys = new Set();
  for (const batch of Object.values(data.batches)) {
    for (const requirement of obligations(batch)) {
      const key = [requirement.target, requirement.lot, requirement.code].join('/');
      if (keys.has(key)) continue;
      keys.add(key);
      if (batch.id === 'G-102' && requirement.code === 'pull') continue;
      if (batch.id === 'G-201' && requirement.code === 'shrink') {
        receiveReport(data, normalizeReport(data, makeReport(requirement, 1, 4.2)));
      } else {
        receiveReport(data, normalizeReport(data, makeReport(requirement)));
      }
    }
  }
  return data;
}

// 质量通告练习场景（合成）：同一面料批 CT-31 的重金属报告 v1 被 N-101、N-102
// 两张连体衣批的 v1 放行单引用；N-101 的 50 件已通过两张交接单流向两家门店，
// N-102 的 60 件从未出库、仍在仓库。通告办理与 Chromium 核对均从此档案开始。
export function noticeSample() {
  const data = empty();
  const shell = { role: 'shell', lot: 'CT-31', supplier: '云棉织造' };
  const snap = { role: 'fastener', lot: 'SN-31', supplier: '星河配件' };
  registerBatch(data, {
    id: 'N-101', style: 'romper', manufactured: '2026-12-07',
    quantity: 50, parts: [shell, snap],
  });
  registerBatch(data, {
    id: 'N-102', style: 'romper', manufactured: '2026-12-08',
    quantity: 60, parts: [{ ...shell }, { ...snap }],
  });
  const keys = new Set();
  for (const batch of Object.values(data.batches)) {
    for (const requirement of obligations(batch)) {
      const key = [requirement.target, requirement.lot, requirement.code].join('/');
      if (keys.has(key)) continue;
      keys.add(key);
      receiveReport(data, normalizeReport(data, makeReport(requirement)));
    }
  }
  for (const id of ['N-101', 'N-102']) {
    const batch = data.batches[id];
    const fingerprint = inspectEvidence(data, batch).fingerprint;
    registerDecision(data, batch, {
      actor: 'han', expectedVersion: 0, fingerprint, outcome: 'released',
      note: '初检全部合格，签发放行单',
    }, id === 'N-101' ? '2026-12-08T08:30:00.000Z' : '2026-12-08T08:40:00.000Z');
  }
  const n101 = data.batches['N-101'];
  const fingerprint = inspectEvidence(data, n101).fingerprint;
  dispatch(data, n101, {
    actor: 'lin', quantity: 30, destination: '晨光童装门店', reference: 'SH-N1',
    expectedRemaining: 50, decision: 1, fingerprint,
  }, '2026-12-08T09:10:00.000Z');
  dispatch(data, n101, {
    actor: 'lin', quantity: 20, destination: '萌芽童装门店', reference: 'SH-N2',
    expectedRemaining: 20, decision: 1, fingerprint,
  }, '2026-12-08T09:40:00.000Z');
  return data;
}
