import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { bundle } from './bundle.js';
import { browserProcess } from './measure.js';
import { noticeJourney } from './notice-journey.js';

// 单独运行：npm run acceptance:notice
// 冷 Chromium、400px 视口、约 640 Kib/s（80 KiB/s）下行，核对质量通告两条批次组。
const temp = await mkdtemp(join(tmpdir(), 'quality-notice-'));
let browser;
try {
  const dist = join(temp, 'dist');
  const manifest = await bundle(dist);
  browser = await browserProcess();
  const run = await noticeJourney(browser, { dist, folder: temp });
  assert.ok(run.phases.queue.scriptBytes <= 10 * 1024, '队列脚本传输须 ≤ 10 KiB');
  console.log(JSON.stringify({
    browser: browser.version(),
    viewport: { width: 400, height: 820 },
    downloadThroughputBytesPerSec: 80 * 1024,
    budgetKiB: 10,
    defaultEntry: manifest.default,
    queueScriptTransferBytes: run.phases.queue.scriptBytes,
    queueOverflow: run.phases.queue.viewportOverflow,
    phases: run.phases,
    notice: run.result,
  }, null, 2));
} finally {
  if (browser) await browser.close();
  await rm(temp, { recursive: true, force: true });
}
