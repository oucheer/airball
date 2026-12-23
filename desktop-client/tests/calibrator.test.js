import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Calibrator, buildCalibrationProfile } from '../web/src/calibration/calibrator.js';
import { DEFAULT_CONFIG } from '../web/src/core/config.js';
import { makeCalibrationFrame, makeHandDetected, makePose } from './helpers.mjs';

const motionCfg = DEFAULT_CONFIG.motion;
const mappingCfg = DEFAULT_CONFIG.mapping;

function runStable(cal, { start = 0, duration = 1700, step = 33, pose = null } = {}) {
  let res = null;
  for (let t = start; t <= start + duration; t += step) {
    res = cal.update(makeCalibrationFrame({ now: t, pose: pose || makePose() }), t);
  }
  return res;
}

test('校准：稳定站立完成采样并进入举手校验', () => {
  const cal = new Calibrator(motionCfg, mappingCfg);
  cal.start(0, 'Right');
  let res = null;
  for (let t = 0; t <= 1700; t += 33) {
    res = cal.update(makeCalibrationFrame({ now: t }), t);
  }
  assert.equal(cal.phase, 'verify_hand');
  assert.ok(cal.profileBase);
  assert.ok(cal.profileBase.half_width >= mappingCfg.calibration.half_width_min);
  assert.ok(cal.profileBase.half_width <= mappingCfg.calibration.half_width_max);
  assert.ok(cal.profileBase.half_height > 0.25);
  assert.match(res.prompt, /举起右手/);
});

test('校准：举起优势手保持后成功，输出 profile', () => {
  const cal = new Calibrator(motionCfg, mappingCfg);
  cal.start(0, 'Right');
  for (let t = 0; t <= 1700; t += 33) cal.update(makeCalibrationFrame({ now: t }), t);
  assert.equal(cal.phase, 'verify_hand');
  let res = null;
  const hand = makeHandDetected('Right', 0.25); // 掌心高于肩(0.36)
  for (let t = 1700; t <= 2600; t += 33) {
    res = cal.update(makeCalibrationFrame({ now: t, hand }), t);
  }
  assert.equal(cal.phase, 'success');
  assert.equal(res.result.dominant_hand, 'Right');
  assert.ok(res.result.center_x > 0.4 && res.result.center_x < 0.6);
  assert.ok(res.result.baseline_anchor);
  assert.equal(cal.active, false);
});

test('校准：站姿波动过大不会完成采样', () => {
  const cal = new Calibrator(motionCfg, mappingCfg);
  cal.start(0, 'Right');
  let res = null;
  for (let i = 0, t = 0; t <= 2000; i += 1, t += 33) {
    const jitter = (i % 2 === 0 ? 0.06 : -0.06);
    res = cal.update(makeCalibrationFrame({ now: t, pose: makePose({ shoulderX: 0.5 + jitter }) }), t);
  }
  assert.equal(cal.phase, 'sampling');
  assert.ok(cal.samples.length < 80);
  assert.match(res.prompt, /波动|自然站立/);
});

test('校准：关键点可见度不足给出提示且不采样', () => {
  const cal = new Calibrator(motionCfg, mappingCfg);
  cal.start(0, 'Right');
  const res = cal.update(makeCalibrationFrame({ now: 0, pose: makePose({ visibility: 0.3 }) }), 33);
  assert.equal(cal.samples.length, 0);
  assert.match(res.prompt, /置信度不足/);
});

test('校准：未检测到人体给出提示', () => {
  const cal = new Calibrator(motionCfg, mappingCfg);
  cal.start(0, 'Right');
  const frame = makeCalibrationFrame({ now: 0 });
  frame.tracking.person_detected = false;
  const res = cal.update(frame, 33);
  assert.match(res.prompt, /未检测到人体/);
});

test('校准：举起另一只手触发左右手校验不一致', () => {
  const cal = new Calibrator(motionCfg, mappingCfg);
  cal.start(0, 'Right');
  for (let t = 0; t <= 1700; t += 33) cal.update(makeCalibrationFrame({ now: t }), t);
  let res = null;
  const wrongHand = makeHandDetected('Left', 0.25, 0.95, 0.4);
  for (let t = 1700; t <= 3100; t += 33) {
    res = cal.update(makeCalibrationFrame({ now: t, otherHand: wrongHand }), t);
    if (cal.phase === 'failed') break;
  }
  assert.equal(cal.phase, 'failed');
  assert.equal(res.failure.reason, 'HANDEDNESS_MISMATCH');
});

test('校准：超时未举手失败', () => {
  const cal = new Calibrator(motionCfg, mappingCfg);
  cal.start(0, 'Right');
  let res = null;
  for (let t = 0; t <= 10500; t += 33) {
    res = cal.update(makeCalibrationFrame({ now: t }), t);
    if (cal.phase === 'failed') break;
  }
  assert.equal(cal.phase, 'failed');
  assert.equal(res.failure.reason, 'HAND_NOT_DETECTED');
});

test('buildCalibrationProfile 使用肩宽与画面宽高比', () => {
  const samples = Array.from({ length: 10 }, () => ({ cx: 0.5, cy: 0.5, sw: 0.2, shoulder_y: 0.36 }));
  const profile = buildCalibrationProfile(samples, mappingCfg, 'Left', { width: 1280, height: 720, mirrored: true }, 123);
  assert.equal(profile.dominant_hand, 'Left');
  assert.ok(Math.abs(profile.half_width - 0.2 * mappingCfg.calibration.half_width_shoulder_factor) < 1e-6);
  const expectedHalfH = Math.min(1.0, Math.max(0.25, profile.half_width * (1280 / 720) * mappingCfg.calibration.half_height_ratio));
  assert.ok(Math.abs(profile.half_height - expectedHalfH) < 1e-5);
  assert.ok(Math.abs(profile.center_y - (0.5 + mappingCfg.calibration.center_y_offset)) < 1e-6);
});
