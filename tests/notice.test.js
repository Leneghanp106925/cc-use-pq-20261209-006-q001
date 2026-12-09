import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Desk } from '../plant/desk.js';
import { Register } from '../plant/store.js';
import { noticeSample } from '../plant/demo.js';
import { noticeExport } from '../quality/notice.js';

const clock = () => '2026-12-09T02:00:00.000Z';

function fixture(t) {
  const folder = mkdtempSync(join(tmpdir(), 'notice-tests-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'desk.json');
  const desk = new Desk(new Register(file, noticeSample), clock);
  return { desk, file, folder };
}

function voidPacket(overrides = {}) {
  return {
    actor: 'wei', request: 'notice-packet',
    reason: '供应商来函声明 LAB-CT-31-metals v1 作废',
    voided: { target: 'material', lot: 'CT-31', code: 'metals', revision: 1, document: 'LAB-CT-31-metals' },
    replacement: {
      target: 'material', lot: 'CT-31', code: 'metals', method: 'SIM-MET', unit: 'mg/kg',
      revision: 3, value: 12.5, document: 'LAB-CT-31-metals',
      laboratory: '合成实验室', tested: '2026-12-09', note: '新版复测超限',
    },
    ...overrides,
  };
}

test('通告核对同时覆盖有交接批次与从未出货批次，门店数量可归集', t => {
  const { desk } = fixture(t);
  const created = desk.createNotice(voidPacket());
  assert.equal(created.outcome, 'created');
  assert.equal(created.notice.id, 'QN-001');
  const impact = created.notice.impact;
  assert.deepEqual(impact.decisions.map(row => [row.batch, row.version, row.outcome]), [
    ['N-101', 1, 'released'], ['N-102', 1, 'released'],
  ]);
  assert.ok(impact.decisions.every(row => row.matched.some(match =>
    match.lot === 'CT-31' && match.code === 'metals' && match.revision === 1)));
  assert.deepEqual(impact.shipments.map(row => [row.reference, row.destination, row.quantity, row.decision]), [
    ['SH-N1', '晨光童装门店', 30, 1],
    ['SH-N2', '萌芽童装门店', 20, 1],
  ]);
  assert.deepEqual(impact.stores.map(store => [store.destination, store.quantity, store.acknowledged]), [
    ['晨光童装门店', 30, false], ['萌芽童装门店', 20, false],
  ]);
  assert.deepEqual(impact.handedBatches.map(batch => batch.id), ['N-101']);
  assert.deepEqual(impact.warehouseBatches.map(batch => [batch.id, batch.remaining]), [['N-102', 60]]);
  assert.deepEqual(impact.totals, {
    decisionCount: 2, shipmentCount: 2, batchCount: 2, handedBatchCount: 1, warehouseBatchCount: 1,
    storeCount: 2, acknowledgedCount: 0, handedQuantity: 50, warehouseQuantity: 60,
    pendingStoreCount: 2, pendingQuantity: 50,
  });
  // 新版不合格结果使两张批次进入待重新核验，库存不得出库。
  assert.equal(desk.inventory('N-101').release, 'recheck');
  assert.equal(desk.inventory('N-102').available, 0);
});

test('同一作废报告的重复办理与同物料批晚到旧报告都不会产生第二张通告', t => {
  const { desk } = fixture(t);
  const first = desk.createNotice(voidPacket());
  const replay = desk.createNotice(voidPacket());
  assert.equal(replay.replayed, true);
  assert.equal(replay.notice.id, first.notice.id);
  const again = desk.createNotice(voidPacket({ request: 'notice-packet-other-flow' }));
  assert.equal(again.outcome, 'existing');
  assert.equal(again.notice.id, 'QN-001');
  assert.equal(desk.notices().length, 1);

  // 整改合格的新版 r4 先到达并重新放行；随后同物料批的晚到旧版 r2 归档为 late。
  const need = desk.inspection('N-101').inspection.items.find(row =>
    row.lot === 'CT-31' && row.code === 'metals');
  const fixed = desk.submitReport({ ...need.report, revision: 4, value: 6, note: '整改合格',
    actor: 'wei', request: 'corrective-r4' });
  assert.equal(fixed.outcome, 'current');
  for (const id of ['N-101', 'N-102']) {
    const observed = desk.inspection(id);
    desk.decide(id, { actor: 'han', request: 'rerelease-' + id, expectedVersion: 1,
      fingerprint: observed.inspection.fingerprint, outcome: 'released', note: '合格整改后重新放行' });
  }
  const late = desk.submitReport({ ...need.report, revision: 2, value: 9, note: '晚到旧版',
    actor: 'wei', request: 'late-r2' });
  assert.equal(late.outcome, 'late');
  assert.equal(late.activeRevision, 4);
  assert.equal(desk.notices().length, 1);
  const notice = desk.notice('QN-001');
  assert.deepEqual(notice.impact.decisions.map(row => row.batch), ['N-101', 'N-102']);
  assert.equal(notice.impact.pending.storeCount, 2);
});

test('部分门店收悉后，未响应门店与原货物留在待处理清单，收悉记录和原交接可查', t => {
  const { desk } = fixture(t);
  desk.createNotice(voidPacket());
  desk.deliverNotice('QN-001', { actor: 'han', request: 'deliver-cg', destination: '晨光童装门店', note: '送达前台' });
  const ack = desk.acknowledgeNotice('QN-001', {
    actor: 'han', request: 'ack-cg', destination: '晨光童装门店', note: '已核对实物与交接单',
  });
  assert.equal(ack.impact.pending.storeCount, 1);
  assert.equal(ack.impact.pending.quantity, 20);
  assert.deepEqual(ack.impact.pending.stores.map(store => [store.destination, store.quantity]),
    [['萌芽童装门店', 20]]);
  const cg = ack.impact.stores.find(store => store.destination === '晨光童装门店');
  assert.equal(cg.receipt.acknowledged.note, '已核对实物与交接单');
  assert.equal(cg.receipt.delivered.note, '送达前台');
  // 原出货记录与原凭证不受通告、再放行影响。
  const stock = desk.inventory('N-101');
  assert.deepEqual(stock.shipments.map(move => [move.reference, move.destination, move.quantity, move.decision]), [
    ['SH-N2', '萌芽童装门店', 20, 1], ['SH-N1', '晨光童装门店', 30, 1],
  ]);
  const certificate = desk.certificate('N-101', 1);
  const metals = certificate.evidence.find(item => item.lot === 'CT-31' && item.code === 'metals');
  assert.equal(metals.reference.revision, 1);
  assert.equal(metals.report.document, 'LAB-CT-31-metals');
});

test('收悉办理受岗位与门店范围约束，错误不改动档案', t => {
  const { desk } = fixture(t);
  desk.createNotice(voidPacket());
  assert.throws(() => desk.createNotice(voidPacket({ request: 'x', actor: 'han' })), { code: 'role' });
  assert.throws(() => desk.acknowledgeNotice('QN-001',
    { actor: 'lin', request: 'a', destination: '晨光童装门店' }), { code: 'role' });
  assert.throws(() => desk.acknowledgeNotice('QN-001',
    { actor: 'han', request: 'b', destination: '不存在的门店' }), { code: 'notice-store' });
  assert.throws(() => desk.notice('QN-999'), { code: 'notice' });
  assert.equal(desk.notice('QN-001').impact.stores[0].acknowledged, false);
});

test('通告、收悉与整改后再放行可落盘恢复，导出清单包含处置与交接', t => {
  const { desk, file } = fixture(t);
  desk.createNotice(voidPacket());
  desk.acknowledgeNotice('QN-001', { actor: 'han', request: 'ack', destination: '晨光童装门店' });
  const need = desk.inspection('N-102').inspection.items.find(row =>
    row.lot === 'CT-31' && row.code === 'metals');
  desk.submitReport({ ...need.report, revision: 4, value: 6, actor: 'wei', request: 'fix' });
  const observed = desk.inspection('N-102');
  desk.decide('N-102', { actor: 'han', request: 'rerelease', expectedVersion: 1,
    fingerprint: observed.inspection.fingerprint, outcome: 'released', note: '重新放行' });

  const reopened = new Desk(new Register(file), clock);
  const notice = reopened.notice('QN-001');
  assert.equal(notice.replacement.revision, 3);
  assert.equal(notice.impact.pending.stores[0].destination, '萌芽童装门店');
  assert.equal(notice.impact.stores.find(s => s.destination === '晨光童装门店').receipt.acknowledged.actor, 'han');
  assert.equal(reopened.inventory('N-102').release, 'released');
  assert.equal(reopened.inventory('N-102').available, 60);

  const tsv = noticeExport(notice).trimEnd().split('\n');
  assert.ok(tsv[0].startsWith('通告号\t物料批'));
  assert.ok(tsv.some(line => line.includes('正式处置') && line.includes('N-102') && line.includes('处置 v1')));
  assert.ok(tsv.some(line => line.includes('真实交接') && line.includes('SH-N2') && line.includes('萌芽童装门店') && line.includes('20')));
  assert.ok(tsv.some(line => line.includes('门店已收悉')));
});
