/**
 * 桌面客户端 E2E 验证（Edge + WebView 同内核的 Chromium）：
 * 模拟数据模式：在线 → 校准 → 定点投篮训练（运球×2 + 投篮命中）→ 暂停/继续 → 结束 → 摘要保存；
 * 设置抽屉；真实摄像头启动/预览/关键点流/停止。
 * 用法：node tests/e2e/e2e_ui.mjs [--url http://127.0.0.1:8770/] [--camera]
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const SHOT_DIR = path.resolve(ROOT, '../docs/screenshots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const args = process.argv.slice(2);
const urlArg = args.indexOf('--url');
const URL = urlArg >= 0 ? args[urlArg + 1] : 'http://127.0.0.1:8770/';
const TEST_CAMERA = args.includes('--camera');

const results = [];
const consoleErrors = [];
function record(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

async function shot(page, name) {
  const file = path.join(SHOT_DIR, name);
  await page.screenshot({ path: file, fullPage: false });
  return file;
}

// 使用系统 Edge（与 WebView2 同内核）与硬件 GPU；不要强制 swiftshader（软件渲染会拖慢主线程）
const browser = await chromium.launch({
  channel: 'msedge',
  headless: true,
  args: ['--enable-gpu', '--ignore-gpu-blocklist'],
});
const context = await browser.newContext({ viewport: { width: 1520, height: 950 }, deviceScaleFactor: 1 });
const page = await context.newPage();
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});
page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));

try {
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForSelector('#app', { timeout: 10000 });

  // 1. 视觉服务在线
  await page.waitForFunction(() => document.querySelector('#pill-vision')?.dataset.tone === 'ok', null, { timeout: 15000, polling: 100 });
  record('视觉服务在线', true, await page.textContent('#pill-vision-v'));

  // 2. 3D 舞台 WebGL 初始化
  const stageReady = await page.evaluate(() => Boolean(window.__aabApp?.stage?._ready));
  record('3D Interaction Stage WebGL 初始化', stageReady);
  await shot(page, '01_initial.png');

  // 3. 进入模拟数据模式
  await page.check('#chk-sim');
  await page.waitForFunction(() => {
    const t = document.querySelector('#pill-state-v')?.textContent || '';
    return t.includes('TRACKING') || t.includes('READY') || t.includes('NO_PERSON');
  }, null, { timeout: 8000, polling: 100 });
  const simVisible = await page.isVisible('#pill-sim');
  record('模拟数据模式标识常显', simVisible, await page.textContent('#pill-sim'));
  await page.waitForTimeout(1200);
  await shot(page, '02_sim_tracking.png');

  // 4. 校准（自然站立 + 举手校验，由模拟数据驱动）
  await page.click('#btn-calibrate');
  await page.waitForFunction(() => document.querySelector('#cal-status')?.textContent?.includes('已校准'), null, { timeout: 15000, polling: 100 });
  const calText = await page.textContent('#cal-prompt');
  record('站位校准完成（含举手校验）', true, calText.slice(0, 80));
  await shot(page, '03_calibrated.png');

  // 5. 开始定点投篮训练
  await page.selectOption('#sel-mode', 'SHOOTING');
  await page.waitForFunction(() => !document.querySelector('#btn-train').disabled, null, { timeout: 5000, polling: 100 });
  await page.click('#btn-train');
  await page.waitForFunction(() => (document.querySelector('#pill-state-v')?.textContent || '').includes('BALL_ATTACHED'), null, { timeout: 5000, polling: 100 });
  record('开始训练 → 虚拟持球 BALL_ATTACHED', true, await page.textContent('#pill-state-v'));
  await page.waitForTimeout(600);
  await shot(page, '04_training_attached.png');

  // 6. 等待两次运球 + 一次投篮并结算
  await page.waitForFunction(() => {
    const shots = Number(document.querySelector('#st-shots')?.textContent || 0);
    const makes = Number(document.querySelector('#st-makes')?.textContent || 0);
    const dribbles = Number(document.querySelector('#st-dribbles')?.textContent || 0);
    return shots >= 1 && makes >= 1 && dribbles >= 2;
  }, null, { timeout: 16000, polling: 100 });
  const stats = {
    dribbles: await page.textContent('#st-dribbles'),
    shots: await page.textContent('#st-shots'),
    makes: await page.textContent('#st-makes'),
    accuracy: await page.textContent('#st-accuracy'),
    quality: await page.textContent('#st-quality'),
    state: await page.textContent('#pill-state-v'),
  };
  record('空气运球×2 + 投篮命中（物理得分 Trigger）', stats.makes === '1' && stats.dribbles === '2' && stats.shots === '1', JSON.stringify(stats));
  await shot(page, '05_after_shot.png');

  // 7. 暂停 / 继续
  await page.click('#btn-pause');
  await page.waitForFunction(() => (document.querySelector('#pill-state-v')?.textContent || '').includes('PAUSED'), null, { timeout: 3000, polling: 100 });
  record('暂停训练 → PAUSED', true, await page.textContent('#pill-state-v'));
  await page.click('#btn-pause');
  await page.waitForFunction(() => !(document.querySelector('#pill-state-v')?.textContent || '').includes('PAUSED'), null, { timeout: 3000, polling: 100 });
  record('继续训练', true, await page.textContent('#pill-state-v'));

  // 8. 结束训练 → 摘要弹窗
  await page.click('#btn-end');
  await page.waitForFunction(() => document.querySelector('#summary-backdrop')?.hidden === false, null, { timeout: 5000, polling: 100 });
  await page.waitForTimeout(400);
  const summaryText = await page.textContent('#summary-body');
  record('结束训练 → 训练摘要弹窗', summaryText.includes('本次训练摘要') && summaryText.includes('命中率'), '');
  await shot(page, '06_summary.png');

  // 9. 保存摘要到本地 JSONL
  await page.click('#btn-summary-save');
  await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('摘要已保存'), null, { timeout: 5000, polling: 100 });
  record('保存训练摘要到本地', true, await page.textContent('#toast'));
  const summaryFile = path.resolve(ROOT, '../data/training_summaries.jsonl');
  const savedExists = fs.existsSync(summaryFile) && fs.readFileSync(summaryFile, 'utf-8').trim().length > 0;
  record('data/training_summaries.jsonl 已写入', savedExists);
  await page.waitForTimeout(500);
  await shot(page, '06b_summary_saved.png');
  await page.click('#btn-summary-close');

  // 10. 设置/诊断抽屉
  await page.click('#btn-settings');
  await page.waitForFunction(() => document.querySelector('#settings-drawer')?.hidden === false, null, { timeout: 3000, polling: 100 });
  const settingsText = await page.textContent('#settings-body');
  record('设置/诊断抽屉（阈值/映射/物理/诊断）', settingsText.includes('动作识别阈值') && settingsText.includes('运行诊断'));
  await page.waitForTimeout(300);
  await shot(page, '07_settings.png');
  await page.click('#btn-settings-close');

  // 11. 退出模拟模式
  await page.uncheck('#chk-sim');
  await page.waitForFunction(() => document.querySelector('#pill-sim')?.hidden === true, null, { timeout: 3000, polling: 100 });
  record('退出模拟数据模式', true);

  // 12. 真实摄像头（可选）
  if (TEST_CAMERA) {
    await page.waitForTimeout(800);
    await page.click('#btn-camera');
    await page.waitForFunction(() => document.querySelector('#pill-camera')?.dataset.tone === 'ok', null, { timeout: 15000, polling: 100 });
    record('真实摄像头启动', true, await page.textContent('#pill-camera-v'));
    await page.waitForFunction(() => document.querySelector('#preview-img')?.classList.contains('visible'), null, { timeout: 8000, polling: 100 });
    await page.waitForFunction(() => (document.querySelector('#pill-tracking-v')?.textContent || '') !== '等待', null, { timeout: 8000, polling: 100 });
    await page.waitForTimeout(2500);
    const camStats = {
      camera: await page.textContent('#pill-camera-v'),
      tracking: await page.textContent('#pill-tracking-v'),
      state: await page.textContent('#pill-state-v'),
      camfps: await page.textContent('#dg-camfps'),
      infer: await page.textContent('#dg-infer'),
      hz: await page.textContent('#dg-hz'),
      preview: await page.textContent('#dg-preview'),
      render: await page.textContent('#dg-render'),
    };
    record('真实摄像头预览 + 关键点流', camStats.camfps !== '--' && camStats.hz !== '--', JSON.stringify(camStats));
    await shot(page, '08_real_camera.png');
    await page.click('#btn-camera');
    await page.waitForFunction(() => document.querySelector('#pill-camera')?.dataset.tone !== 'ok', null, { timeout: 8000, polling: 100 });
    record('停止摄像头并释放', true, await page.textContent('#pill-camera-v'));
  }
} catch (err) {
  record('E2E 流程异常', false, err?.message || String(err));
  try {
    await shot(page, '99_error.png');
  } catch {
    /* ignore */
  }
} finally {
  const failed = results.filter((r) => !r.ok);
  console.log(`\n===== E2E 结果: ${results.length - failed.length}/${results.length} 通过 =====`);
  if (consoleErrors.length) {
    console.log('浏览器控制台错误:');
    for (const e of consoleErrors.slice(0, 15)) console.log('  -', e);
  } else {
    console.log('浏览器控制台错误: 无');
  }
  fs.writeFileSync(path.join(SHOT_DIR, 'e2e_result.json'), JSON.stringify({ results, consoleErrors, timestamp: new Date().toISOString() }, null, 2));
  await browser.close();
  process.exit(failed.length > 0 ? 1 : 0);
}
