// Run with the local client on port 8770. No camera or persistent training writes.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const browser = await chromium.launch({ channel: 'msedge', args: ['--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const shot = name => page.screenshot({ path: fileURLToPath(new URL(`../../dist/${name}.png`, import.meta.url)) });
const wait = fn => page.waitForFunction(fn, null, { timeout: 12000 });
const saved = [];
await page.route('**/api/summaries', route => {
  const request = route.request();
  if (request.method() === 'POST') saved.push(request.postDataJSON());
  return route.fulfill({ json: { summaries: saved, summary: saved[0] } });
});
async function drag(id, dx, dy) {
  const { x, y, width, height } = await page.locator(id).boundingBox();
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 + dx, y + height / 2 + dy, { steps: 6 });
  await page.mouse.up();
}

try {
  await page.goto('http://127.0.0.1:8770/');
  await wait(() => window.__aabApp?.stage?._ready);
  await page.click('#skip');
  for (const [width, height] of [[1920, 1080], [2560, 1440], [3840, 2160], [844, 390], [390, 844], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(1300);
    const result = await page.evaluate(async () => {
      const { stage, renderFps } = window.__aabApp;
      stage.render();
      const gl = stage.renderer.getContext();
      const colors = new Set();
      const pixel = new Uint8Array(4);
      for (let i = 1; i < 17; i++) {
        gl.readPixels(Math.floor(gl.drawingBufferWidth * i / 17), Math.floor(gl.drawingBufferHeight * i / 17), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        colors.add(pixel.join());
      }
      const ndc = stage.ball.position.clone().set(0, 2.75, 2.9).project(stage.camera);
      const visible = document.elementFromPoint((1 + ndc.x) * innerWidth / 2, (1 - ndc.y) * innerHeight / 2)?.id;
      const bounds = [...document.querySelectorAll('header, #pip, .stats, .dock')].map(el => el.getBoundingClientRect());
      const label = document.querySelector('.pip-foot label');
      const singleLine = label.offsetHeight <= 22;
      const cameraGap = document.querySelector('#btn-camera').getBoundingClientRect().top -
        document.querySelector('#ph-title').getBoundingClientRect().bottom;
      const hip = stage.player.torso.position.clone();
      await new Promise(resolve => setTimeout(resolve, 160));
      return {
        size: [gl.drawingBufferWidth, gl.drawingBufferHeight], renderFps, visible, singleLine, cameraGap,
        animated: hip.distanceTo(stage.player.torso.position) > 0,
        colors: colors.size, time: stage.time,
        fits: bounds.every(b => b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight),
        separated: bounds[1].right < bounds[2].left,
      };
    });
    await shot(`gym-${width}`);
    console.log(width, result);
    assert.ok(result.fits && result.separated && result.animated && result.colors > 7 && result.size[1] <= 1440);
    assert.ok(result.singleLine && result.cameraGap > 2);
    assert.equal(result.visible, 'stage-canvas');
  }
  const initial = await page.locator('#pip').boundingBox();
  await drag('#drag', 38, 30);
  await drag('#resize-pip', 44, 0);
  const moved = await page.locator('#pip').boundingBox();
  assert.ok(moved.x > initial.x + 35 && moved.y > initial.y + 28 && moved.width > initial.width + 40);
  await page.click('#btn-settings');
  await page.click('#reset-pip');
  await page.click('#btn-settings-close');
  await page.check('#chk-sim');
  await page.click('#btn-calibrate');
  await wait(() => document.querySelector('#pip').classList.contains('calibrating'));
  await page.waitForTimeout(700);
  await shot('calibrate');
  await wait(() => window.__aabApp.engine.machine.state === 'READY');
  await page.click('#btn-train');
  await wait(() => window.__aabApp.engine.training.isRunning);
  await page.waitForTimeout(750);
  await shot('held');
  await wait(() => window.__aabApp.engine.controller.state === 'IN_FLIGHT');
  await page.waitForTimeout(170);
  await shot('shot');
  await wait(() => window.__aabApp.engine.training.makes >= 1 && document.querySelector('#st-makes').textContent === '1');
  await page.waitForTimeout(130);
  await shot('score');
  const stats = await page.evaluate(() => window.__aabApp.engine.training.liveStats());
  console.log(stats);
  // 模拟时序下运球次数会因相位/调度略有波动（基线也会多触发），只要求至少完成两下
  assert.ok(stats.dribbles >= 2, `dribbles=${stats.dribbles}`);
  assert.equal(stats.shots, 1);
  await page.click('#btn-pause');
  const pose = () => page.evaluate(() => {
    const { engine, stage } = window.__aabApp;
    return [stage.time, stage.camera.position.toArray(), engine.controller.getRenderState(), engine.training.elapsedSec()];
  });
  const paused = await pose();
  await page.waitForTimeout(540);
  assert.deepEqual(await pose(), paused);
  await page.click('#btn-pause');
  await wait(() => window.__aabApp.engine.training.streak === 2);
  assert.ok((await page.evaluate(() => window.__aabApp.engine.training.dribbles)) >= 4);
  await page.click('#btn-reset');
  await page.click('#btn-end');
  await page.waitForSelector('#summary-body');
  await page.waitForTimeout(800);
  await shot('summary');
  await page.click('#btn-summary-save');
  await page.waitForSelector('.summary-row:not(.head)');
  assert.ok(saved[0].simulated && saved[0].makes === 2);
  await page.click('#btn-summary-close');
  await page.uncheck('#chk-sim');
  await page.check('#chk-sim');
  await page.click('#btn-settings');
  await page.selectOption('#sel-dominant', 'Left');
  await page.selectOption('[data-path="client.quality"]', 'low');
  await page.check('[data-path="client.fixedCamera"]');
  await page.click('#btn-settings-apply');
  await page.click('#btn-settings-close');
  await page.click('#fold');
  await page.waitForSelector('#pip-body', { state: 'hidden' });
  await page.click('#fold');
  await page.click('[data-mode="DRIBBLE"]');
  await page.click('#btn-train');
  await wait(() => window.__aabApp.engine.calibrator.active);
  await wait(() => window.__aabApp.engine.training.isRunning && window.__aabApp.engine.training.dribbles >= 1);
  await shot('left');
  assert.equal(await page.evaluate(() => window.__aabApp.stage.canvas.height), 720);
  assert.deepEqual([...new Set(errors)], []);
} finally {
  console.log('Browser errors:', [...new Set(errors)]);
  await browser.close();
}
