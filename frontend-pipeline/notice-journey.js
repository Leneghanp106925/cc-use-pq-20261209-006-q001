import assert from 'node:assert/strict';
import { join } from 'node:path';
import { openDesk } from '../launch.js';
import { instrument } from './measure.js';
import { noticeSample } from '../plant/demo.js';

// 真实 Chromium（冷缓存、400px、640 Kib/s 下行）办理质量通告全链：
// 队列预算 → 签发通告 → 核对“有交接 / 从未出货”两组批次 → 部分门店收悉 →
// 合格整改依据共享报告 → 两批重新放行 → 待处理清单与原记录留存 → 去重与晚到旧版。
export async function noticeJourney(browser, { dist, folder }) {
  const station = await openDesk({
    port: 0, file: join(folder, 'notice.json'), dist,
    clock: () => '2026-12-09T02:00:00.000Z', initial: noticeSample,
  });
  const monitor = await instrument(browser);
  const { page, ready, measure } = monitor;
  const phases = {};
  try {
    await page.goto(station.origin + '/');
    await ready('queue');
    assert.equal(await page.locator('tbody tr').count(), 2, '种子队列应有 N-101、N-102 两批');
    await page.locator('nav a[href="/?view=notice"]').waitFor();
    phases.queue = await measure();
    assert.equal(phases.queue.viewportOverflow, false, '400px 队列不得横向溢出');
    assert.ok(phases.queue.scriptBytes <= 10 * 1024,
      '默认入口队列累计脚本传输 ' + phases.queue.scriptBytes + ' B 超过 10 KiB');

    // 从 N-101 检验页的 CT-31 重金属 v1 行发起“通告作废”。
    await page.getByRole('link', { name: 'N-101', exact: true }).click();
    await ready('inspection');
    const metalsRow = page.locator('tbody tr')
      .filter({ hasText: 'CT-31' }).filter({ hasText: '重金属' });
    await metalsRow.getByRole('link', { name: '通告作废' }).click();
    await ready('notice-form');
    await page.getByRole('textbox', { name: '作废说明' })
      .fill('供应商来函：LAB-CT-31-metals v1 作废，引用该版放行的童装需核查');
    // 新版故意编号 v3，为随后“晚到旧版 v2”留出乱序到达空间。
    await page.getByRole('spinbutton', { name: '新版报告版本' }).fill('3');
    await page.getByRole('spinbutton', { name: '新版实测值' }).fill('12.5');
    await page.getByRole('textbox', { name: '新版检验说明' }).fill('新版复测重金属超限');
    await page.getByRole('button', { name: '签发质量通告' }).click();
    await page.getByRole('heading', { name: '质量通告 QN-001' }).waitFor();
    await ready('notice');
    phases.noticeCreated = await measure();

    for (const text of ['SH-N1', 'SH-N2', '晨光童装门店', '萌芽童装门店',
      '核对一 · 曾采用作废报告的正式处置', '核对二 · 曾采用作废报告的真实交接',
      '核对三 · 从未出货的涉事批次（仓库留存）']) {
      await page.getByText(text, { exact: false }).first().waitFor();
    }

    // 通告送达两家门店（台内登记送达），随后只让晨光在 UI 上确认收悉。
    const delivered = await page.evaluate(async () => {
      const post = async (path, body) => {
        const response = await fetch(path, { method: 'POST',
          headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        return response.json();
      };
      const cg = await post('/api/notices/QN-001/deliver',
        { actor: 'han', request: 'deliver-cg', destination: '晨光童装门店', note: '通告送达门店前台' });
      const my = await post('/api/notices/QN-001/deliver',
        { actor: 'han', request: 'deliver-my', destination: '萌芽童装门店', note: '通告送达门店前台' });
      return { cg: cg.impact.stores.find(s => s.destination === '晨光童装门店').receipt.delivered?.timestamp ?? null,
        my: my.impact.stores.find(s => s.destination === '萌芽童装门店').receipt.delivered?.timestamp ?? null };
    });
    assert.ok(delivered.cg && delivered.my, '两家门店均应登记送达');

    const cgRow = page.locator('tbody tr')
      .filter({ hasText: '晨光童装门店' })
      .filter({ has: page.getByRole('button', { name: '登记收悉' }) });
    await cgRow.getByRole('textbox').fill('已核对实物与交接单，留存整改资料');
    await cgRow.getByRole('button', { name: '登记收悉' }).click();
    await page.locator('.status.acknowledged').first().waitFor();
    await ready('notice');
    assert.equal(await page.locator('.status.acknowledged').count(), 1);
    assert.ok(await page.getByText('已核对实物与交接单，留存整改资料').first().isVisible());
    assert.ok(await page.getByText('待响应 1 家 · 20 件').isVisible());
    const myRow = page.locator('tbody tr')
      .filter({ hasText: '萌芽童装门店' })
      .filter({ has: page.getByRole('button', { name: '登记收悉' }) });
    assert.ok(await myRow.isVisible(), '未响应门店仍保留登记入口与原货物');

    // 仓库收到同物料批的合格整改依据 v4（共享报告，一次收录影响两批）。
    const decisionsPanel = page.locator('section.panel')
      .filter({ has: page.getByRole('heading', { name: '核对一 · 曾采用作废报告的正式处置' }) });
    await decisionsPanel.getByRole('link', { name: 'N-101', exact: true }).click();
    await ready('inspection');
    assert.equal(await page.locator('.summary .recheck').count(), 1);
    assert.equal(await page.locator('.summary .failed').count(), 1);
    const metalsRow2 = page.locator('tbody tr')
      .filter({ hasText: 'CT-31' }).filter({ hasText: '重金属' });
    await metalsRow2.getByRole('link', { name: '收录更正' }).click();
    await ready('report');
    await page.getByRole('spinbutton', { name: '实测值' }).fill('6');
    await page.getByRole('textbox', { name: '检验说明' }).fill('整改后复测合格');
    await page.getByRole('button', { name: '收录报告' }).click();
    await page.getByText(/已收录 · 涉及 N-101、N-102/).waitFor();
    await page.getByRole('link', { name: '返回检验', exact: true }).click();
    await ready('inspection');
    assert.equal(await page.locator('.summary .passed').count(), 1);
    await page.getByRole('textbox', { name: '处置说明' }).fill('整改合格，重新放行');
    await page.getByRole('button', { name: '签发处置单' }).click();
    await page.getByText('v2', { exact: true }).waitFor();
    await ready('inspection');

    // N-102 共享同一合格报告，同样重新办理放行（其 60 件从未出货）。
    await page.locator('nav a[href="?"]').click();
    await ready('queue');
    await page.getByRole('link', { name: 'N-102', exact: true }).click();
    await ready('inspection');
    assert.equal(await page.locator('.summary .passed').count(), 1);
    await page.getByRole('textbox', { name: '处置说明' }).fill('整改合格，仓库重新放行');
    await page.getByRole('button', { name: '签发处置单' }).click();
    await page.getByText('v2', { exact: true }).waitFor();
    await ready('inspection');

    // 回到通告详情核对留存状态。
    await page.locator('nav a[href="/?view=notice"]').click();
    await ready('notice');
    await page.getByRole('link', { name: 'QN-001', exact: true }).click();
    await ready('notice');
    phases.noticeFinal = await measure();

    assert.equal(await decisionsPanel.locator('tbody tr').count(), 2, '作废处置核对仍只有 v1 两份');
    const shipmentsPanel = page.locator('section.panel')
      .filter({ has: page.getByRole('heading', { name: '核对二 · 曾采用作废报告的真实交接' }) });
    assert.equal(await shipmentsPanel.locator('tbody tr').count(), 2, '真实交接仍为 SH-N1/SH-N2');
    assert.equal(await page.locator('.status.acknowledged').count(), 1, '晨光收悉结果保留');
    assert.ok(await page.getByText('待响应 1 家 · 20 件').isVisible(), '萌芽仍在待处理清单');
    const warehousePanel = page.locator('section.panel')
      .filter({ has: page.getByRole('heading', { name: '核对三 · 从未出货的涉事批次（仓库留存）' }) });
    assert.ok(await warehousePanel.getByText('N-102').isVisible());
    assert.ok(await warehousePanel.getByText('60').first().isVisible());
    assert.ok(await page.getByText('v2·新版依据').first().isVisible(), '沿革展示整改后新版处置');

    const result = await page.evaluate(async () => {
      const read = async path => (await fetch(path)).json();
      const post = async (path, body) => {
        const response = await fetch(path, { method: 'POST',
          headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        return { status: response.status, body: await response.json() };
      };
      const before = await read('/api/notices/QN-001');
      const duplicate = await post('/api/notices', {
        actor: 'wei', request: 'dup-notice-other-flow', reason: '重复提交同一作废声明',
        voided: { target: 'material', lot: 'CT-31', code: 'metals', revision: 1,
          document: 'LAB-CT-31-metals' },
        replacement: { code: 'metals', method: 'SIM-MET', unit: 'mg/kg', revision: 3, value: 12.5,
          document: 'LAB-CT-31-metals', laboratory: '合成实验室', tested: '2026-12-09', note: '重复包' },
      });
      const late = await post('/api/reports', {
        actor: 'wei', request: 'late-old-r2', target: 'material', lot: 'CT-31', code: 'metals',
        method: 'SIM-MET', unit: 'mg/kg', revision: 2, value: 9,
        document: 'LAB-CT-31-metals', laboratory: '合成实验室', tested: '2026-12-08', note: '晚到旧版',
      });
      const list = await read('/api/notices');
      const cert101 = await read('/api/batches/N-101/certificate?version=1');
      const stock101 = await read('/api/batches/N-101/stock');
      const stock102 = await read('/api/batches/N-102/stock');
      const trace = await read('/api/trace/CT-31');
      return {
        impact: {
          decisions: before.impact.decisions.map(d => [d.batch, d.version, d.outcome]),
          shipments: before.impact.shipments.map(s => [s.reference, s.destination, s.quantity, s.decision]),
          stores: before.impact.stores.map(s => [s.destination, s.quantity, Boolean(s.receipt?.acknowledged)]),
          pending: [before.impact.pending.storeCount, before.impact.pending.quantity,
            before.impact.pending.stores.map(s => s.destination)],
          warehouse: before.impact.warehouseBatches.map(b => [b.id, b.remaining, b.release]),
        },
        duplicate: { status: duplicate.status, outcome: duplicate.body.outcome, id: duplicate.body.notice?.id },
        late: { status: late.status, outcome: late.body.outcome, activeRevision: late.body.activeRevision },
        noticeCount: list.length,
        certificate101: { outcome: cert101.outcome,
          metalsRevision: cert101.evidence.find(i => i.lot === 'CT-31' && i.code === 'metals').reference.revision },
        stock101: { release: stock101.release, available: stock101.available,
          shipments: stock101.shipments.map(m => [m.reference, m.destination, m.quantity, m.decision]) },
        stock102: { release: stock102.release, available: stock102.available, remaining: stock102.remaining },
        traceTotals: trace.totals,
        currentMetalsHistory: trace.reports.find(r => r.code === 'metals').history.map(r => r.revision),
      };
    });

    assert.deepEqual(result.impact.decisions, [['N-101', 1, 'released'], ['N-102', 1, 'released']]);
    assert.deepEqual(result.impact.shipments, [
      ['SH-N1', '晨光童装门店', 30, 1], ['SH-N2', '萌芽童装门店', 20, 1]]);
    assert.deepEqual(result.impact.stores, [
      ['晨光童装门店', 30, true], ['萌芽童装门店', 20, false]]);
    assert.deepEqual(result.impact.pending, [1, 20, ['萌芽童装门店']]);
    assert.deepEqual(result.impact.warehouse, [['N-102', 60, 'released']]);
    assert.equal(result.duplicate.status, 200);
    assert.equal(result.duplicate.outcome, 'existing');
    assert.equal(result.duplicate.id, 'QN-001');
    assert.equal(result.late.status, 200);
    assert.equal(result.late.outcome, 'late');
    assert.equal(result.late.activeRevision, 4);
    assert.equal(result.noticeCount, 1, '晚到旧报告与重复提交不得产生第二张通告');
    assert.equal(result.certificate101.outcome, 'released');
    assert.equal(result.certificate101.metalsRevision, 1);
    assert.equal(result.stock101.release, 'released');
    assert.equal(result.stock101.available, 0);
    assert.equal(result.stock102.release, 'released');
    assert.equal(result.stock102.available, 60);
    assert.deepEqual(result.traceTotals, { initial: 110, shipped: 50, remaining: 60, available: 60 });
    assert.deepEqual(result.currentMetalsHistory, [4, 3, 2, 1]);
    assert.equal(monitor.errors.length, 0, '浏览器不得有页面脚本错误: ' + monitor.errors.join(' / '));

    return { phases, result };
  } finally {
    await monitor.context.close();
    await new Promise(resolve => station.service.close(resolve));
  }
}
