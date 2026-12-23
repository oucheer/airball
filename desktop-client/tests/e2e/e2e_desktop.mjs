/**
 * 真实桌面窗口 E2E：通过 CDP 连接由 desktop-client/main.py 启动的 Edge 应用窗口（与用户看到的窗口一致）。
 * 流程：在线 → 模拟数据校准 → 定点投篮（运球×2 + 投篮命中）→ 暂停/继续 → 结束 → 摘要保存 → 设置抽屉 → 真实摄像头 → 停止。
 * 前置：视觉服务已启动；桌面客户端以 AAB_REMOTE_DEBUG_PORT=9222 启动。
 * 用法：node desktop-client/tests/e2e/e2e_desktop.mjs [--camera]
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const SHOT_DIR = path.resolve(ROOT, 'docs/screenshots');
fs.mkdirSync(SHOT_DIR, { recursive: true });
const TEST_CAMERA = process.argv.includes('--camera');
const CDP = process.env.AAB_CDP_URL || 'http://127.0.0.1:9222';

const results = [];
const consoleErrors = [];
function record(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOT_DIR, name) });
}

const browser = await chromium.connectOverCDP(CDP, { timeout: 20000 });
const pages = browser.contexts().flatMap((c) => c.pages());
const page = pages.find((p) => p.url().startsWith('http://127.0.0.1:')) || pages[0];
if (!page) {
  console.log('FAIL  未找到桌面应用页面');
  process.exit(1);
}
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));

try {
  await page.waitForFunction(() => document.querySelector('#pill-vision')?.dataset.tone === 'ok', null, { timeout: 20000, polling: 100 });
  record('桌面窗口：视觉服务在线', true, await page.textContent('#pill-vision-v'));
  record('桌面窗口：3D 舞台 WebGL', await page.evaluate(() => Boolean(window.__aabApp?.stage?._ready)), `renderFps=${await page.evaluate(() => window.__aabApp?.renderFps)}`);
  await shot(page, 'd01_initial.png');

  // 模拟数据
  await page.check('#chk-sim');
  await page.waitForFunction(() => {
    const t = document.querySelector('#pill-state-v')?.textContent || '';
    return t.includes('TRACKING') || t.includes('READY') || t.includes('NO_PERSON');
  }, null, { timeout: 8000, polling: 100 });
  record('模拟数据模式标识常显', await page.isVisible('#pill-sim'));
  await page.waitForTimeout(1200);
  await shot(page, 'd02_sim.png');

  // 校准
  await page.click('#btn-calibrate');
  await page.waitForFunction(() => document.querySelector('#cal-status')?.textContent?.includes('已校准'), null, { timeout: 15000, polling: 100 });
  record('站位校准（站立采样 + 举手校验）', true, (await page.textContent('#cal-prompt')).slice(0, 70));
  await shot(page, 'd03_calibrated.png');

  // 训练
  await page.selectOption('#sel-mode', 'SHOOTING');
  await page.waitForFunction(() => !document.querySelector('#btn-train').disabled, null, { timeout: 5000, polling: 100 });
  await page.click('#btn-train');
  await page.waitForFunction(() => (document.querySelector('#pill-state-v')?.textContent || '').includes('BALL_ATTACHED'), null, { timeout: 5000, polling: 100 });
  record('开始训练 → 虚拟持球', true, await page.textContent('#pill-state-v'));
  await page.waitForTimeout(700);
  await shot(page, 'd04_attached.png');

  await page.waitForFunction(() => {
    const shots = Number(document.querySelector('#st-shots')?.textContent || 0);
    const makes = Number(document.querySelector('#st-makes')?.textContent || 0);
    const dribbles = Number(document.querySelector('#st-dribbles')?.textContent || 0);
    return shots >= 1 && makes >= 1 && dribbles >= 2;
  }, null, { timeout: 28000, polling: 150 });
  const stats = {
    dribbles: await page.textContent('#st-dribbles'),
    shots: await page.textContent('#st-shots'),
    makes: await page.textContent('#st-makes'),
    accuracy: await page.textContent('#st-accuracy'),
    quality: await page.textContent('#st-quality'),
    state: await page.textContent('#pill-state-v'),
  };
  record('空气运球×2 + 投篮命中', stats.makes === '1' && stats.shots === '1' && Number(stats.dribbles) >= 2, JSON.stringify(stats));
  await shot(page, 'd05_scored.png');

  // 暂停/继续
  await page.click('#btn-pause');
  await page.waitForFunction(() => (document.querySelector('#pill-state-v')?.textContent || '').includes('PAUSED'), null, { timeout: 3000, polling: 100 });
  record('暂停训练', true);
  await page.click('#btn-pause');
  await page.waitForFunction(() => !(document.querySelector('#pill-state-v')?.textContent || '').includes('PAUSED'), null, { timeout: 3000, polling: 100 });
  record('继续训练', true, await page.textContent('#pill-state-v'));

  // 结束 → 摘要
  await page.click('#btn-end');
  await page.waitForFunction(() => document.querySelector('#summary-backdrop')?.hidden === false, null, { timeout: 5000, polling: 100 });
  await page.waitForTimeout(400);
  const summaryText = await page.textContent('#summary-body');
  record('结束训练 → 训练摘要', summaryText.includes('本次训练摘要') && summaryText.includes('追踪质量'));
  await shot(page, 'd06_summary.png');

  await page.click('#btn-summary-save');
  await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('摘要已保存'), null, { timeout: 6000, polling: 100 });
  record('保存训练摘要', true, await page.textContent('#toast'));
  await page.click('#btn-summary-close');

  // 设置抽屉
  await page.click('#btn-settings');
  await page.waitForFunction(() => document.querySelector('#settings-drawer')?.hidden === false, null, { timeout: 3000, polling: 100 });
  await page.waitForTimeout(300);
  record('设置/诊断抽屉', (await page.textContent('#settings-body')).includes('动作识别阈值'));
  await shot(page, 'd07_settings.png');
  await page.click('#btn-settings-close');

  await page.uncheck('#chk-sim');
  await page.waitForFunction(() => document.querySelector('#pill-sim')?.hidden === true, null, { timeout: 3000, polling: 100 });
  record('退出模拟数据模式', true);

  if (TEST_CAMERA) {
    await page.waitForTimeout(800);
    await page.click('#btn-camera');
    await page.waitForFunction(() => document.querySelector('#pill-camera')?.dataset.tone === 'ok', null, { timeout: 35000, polling: 150 });
    record('真实摄像头启动', true, await page.textContent('#pill-camera-v'));
    await page.waitForFunction(() => document.querySelector('#preview-img')?.classList.contains('visible'), null, { timeout: 15000, polling: 100 });
    await page.waitForFunction(() => (document.querySelector('#pill-tracking-v')?.textContent || '') !== '等待', null, { timeout: 15000, polling: 100 });
    await page.waitForTimeout(6000);
    const camStats = {
      camera: await page.textContent('#pill-camera-v'),
      tracking: await page.textContent('#pill-tracking-v'),
      state: await page.textContent('#pill-state-v'),
      camfps: await page.textContent('#dg-camfps'),
      infer: await page.textContent('#dg-infer'),
      hz: await page.textContent('#dg-hz'),
      preview: await page.textContent('#dg-preview'),
      render: await page.textContent('#dg-render'),
      latency: await page.textContent('#dg-latency'),
    };
    record('真实摄像头预览 + 关键点流', camStats.camfps !== '--' && camStats.hz !== '--', JSON.stringify(camStats));
    await shot(page, 'd08_real_camera.png');
    const health = await page.evaluate(() => window.__aabApp.lastHealth?.metrics || null);
    fs.writeFileSync(path.join(SHOT_DIR, 'desktop_camera_metrics.json'), JSON.stringify({ ui: camStats, health, timestamp: new Date().toISOString() }, null, 2));
    await page.click('#btn-camera');
    await page.waitForFunction(() => document.querySelector('#pill-camera')?.dataset.tone !== 'ok', null, { timeout: 8000, polling: 100 });
    record('停止摄像头并释放', true, await page.textContent('#pill-camera-v'));
  }
} catch (err) {
  record('E2E 流程异常', false, err?.message || String(err));
  try {
    await shot(page, 'd99_error.png');
  } catch {
    /* ignore */
  }
} finally {
  const failed = results.filter((r) => !r.ok);
  console.log(`\n===== 桌面窗口 E2E 结果: ${results.length - failed.length}/${results.length} 通过 =====`);
  console.log(consoleErrors.length ? `浏览器控制台错误: ${consoleErrors.slice(0, 5).join(' | ')}` : '浏览器控制台错误: 无');
  fs.writeFileSync(path.join(SHOT_DIR, 'e2e_desktop_result.json'), JSON.stringify({ results, consoleErrors, timestamp: new Date().toISOString() }, null, 2));
  try {
    const cdp = await browser.newBrowserCDPSession();
    await cdp.send('Browser.close');
  } catch {
    await browser.close().catch(() => {});
  }
  process.exit(failed.length > 0 ? 1 : 0);
}
