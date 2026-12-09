import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { bundle } from '../frontend-pipeline/bundle.js';
import { openDesk } from '../launch.js';
import { noticeSample } from '../plant/demo.js';

async function fixture(t) {
  const folder = await mkdtemp(join(tmpdir(), 'notice-http-'));
  const dist = join(folder, 'dist');
  await bundle(dist);
  const station = await openDesk({
    dist, port: 0, file: join(folder, 'notice.json'),
    clock: () => '2026-12-09T02:00:00.000Z', initial: noticeSample,
  });
  t.after(async () => {
    await new Promise(resolve => station.service.close(resolve));
    await rm(folder, { recursive: true, force: true });
  });
  const read = async path => {
    const response = await fetch(station.origin + path);
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const post = async (path, body) => {
    const response = await fetch(station.origin + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  return { ...station, read, post };
}

const packet = {
  actor: 'wei', request: 'http-notice',
  reason: '供应商声明 LAB-CT-31-metals v1 作废',
  voided: { target: 'material', lot: 'CT-31', code: 'metals', revision: 1, document: 'LAB-CT-31-metals' },
  replacement: {
    code: 'metals', method: 'SIM-MET', unit: 'mg/kg', revision: 3, value: 12.5,
    document: 'LAB-CT-31-metals', laboratory: '合成实验室', tested: '2026-12-09', note: '新版超限',
  },
};

test('质量通告 HTTP 路由：签发、核对、送达收悉、导出与去重', async t => {
  const { origin, read, post } = await fixture(t);
  assert.deepEqual((await read('/api/notices')).body, []);

  const created = await post('/api/notices', packet);
  assert.equal(created.status, 200);
  assert.equal(created.body.outcome, 'created');
  assert.equal(created.body.notice.id, 'QN-001');
  assert.deepEqual(created.body.notice.impact.shipments.map(s => s.reference), ['SH-N1', 'SH-N2']);

  const detail = await read('/api/notices/QN-001');
  assert.equal(detail.status, 200);
  assert.equal(detail.body.impact.totals.storeCount, 2);

  const exported = await fetch(origin + '/api/notices/QN-001/export');
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('content-type'), /text\/tab-separated-values/);
  assert.match(exported.headers.get('content-disposition'), /QN-001-notice\.tsv/);
  const tsv = await exported.text();
  assert.ok(tsv.includes('正式处置') && tsv.includes('N-102'));
  assert.ok(tsv.includes('真实交接') && tsv.includes('萌芽童装门店') && tsv.includes('20'));

  const deliver = await post('/api/notices/QN-001/deliver',
    { actor: 'han', request: 'd1', destination: '晨光童装门店' });
  assert.equal(deliver.status, 200);
  assert.ok(deliver.body.impact.stores[0].receipt.delivered);
  const ack = await post('/api/notices/QN-001/ack',
    { actor: 'han', request: 'a1', destination: '晨光童装门店', note: '门店收悉' });
  assert.equal(ack.status, 200);
  assert.equal(ack.body.impact.pending.storeCount, 1);
  assert.equal(ack.body.impact.pending.quantity, 20);

  const wrongRole = await post('/api/notices/QN-001/ack',
    { actor: 'lin', request: 'a2', destination: '萌芽童装门店' });
  assert.equal(wrongRole.status, 403);
  assert.equal(wrongRole.body.code, 'role');
  const wrongStore = await post('/api/notices/QN-001/ack',
    { actor: 'han', request: 'a3', destination: '别的门店' });
  assert.equal(wrongStore.status, 400);
  assert.equal(wrongStore.body.code, 'notice-store');
  const missing = await read('/api/notices/QN-999');
  assert.equal(missing.status, 404);
  assert.equal(missing.body.code, 'notice');
  const badVoid = await post('/api/notices', { ...packet, request: 'bad-void',
    voided: { ...packet.voided, revision: 9 } });
  assert.equal(badVoid.status, 404);
  assert.equal(badVoid.body.code, 'void-report');

  const duplicate = await post('/api/notices', { ...packet, request: 'http-dup' });
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.body.outcome, 'existing');
  assert.equal(duplicate.body.notice.id, 'QN-001');
  const list = await read('/api/notices');
  assert.equal(list.body.length, 1);
});
