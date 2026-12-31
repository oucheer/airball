import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ActionDetector } from '../web/src/motion/actionDetector.js';
import { DEFAULT_CONFIG } from '../web/src/core/config.js';
import { makeFeatureFrame } from './helpers.mjs';

const motionCfg = DEFAULT_CONFIG.motion;

function feed(detector, samples, startT = 0, dt = 33) {
  const events = [];
  let t = startT;
  for (const s of samples) {
    const frame = makeFeatureFrame({ ...s, now: t });
    const evt = detector.process(frame, { dominant: 'Right', state: s.state || 'BALL_ATTACHED', now: t });
    if (evt) events.push(evt);
    t += dt;
  }
  return events;
}

function downwardSamples({ from = 0.52, to = 0.80, steps = 7, speed = null, elbow = 120 } = {}) {
  const out = [];
  for (let i = 0; i < steps; i += 1) {
    const y = from + ((to - from) * i) / (steps - 1);
    const vy = speed ?? ((to - from) / ((steps - 1) * 0.033));
    out.push({ y, vy, elbow });
  }
  return out;
}

test('空气运球：向下位移与速度达标触发一次，冷却与重臂防止连续触发', () => {
  const det = new ActionDetector(motionCfg);
  const samples = downwardSamples({ from: 0.52, to: 0.80, steps: 7 });
  const events = feed(det, samples);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'DRIBBLE');
  assert.equal(events[0].source, 'hand');
  assert.ok(events[0].features.downward_displacement >= motionCfg.actions.dribble.min_downward_displacement);
  assert.ok(events[0].features.downward_speed >= motionCfg.actions.dribble.min_downward_speed);
  // 继续向下抖动不应再次触发（未重新抬起）
  const more = feed(det, [{ y: 0.81, vy: 0.8 }, { y: 0.80, vy: 0.7 }, { y: 0.82, vy: 0.9 }], 7 * 33 + 10);
  assert.equal(more.length, 0);
});

test('空气运球：位移不足不触发', () => {
  const det = new ActionDetector(motionCfg);
  const events = feed(det, downwardSamples({ from: 0.52, to: 0.60, steps: 6 }));
  assert.equal(events.length, 0);
});

test('空气运球：速度不足不触发', () => {
  const det = new ActionDetector(motionCfg);
  const events = feed(det, downwardSamples({ from: 0.52, to: 0.80, steps: 12, speed: 0.4 }));
  assert.equal(events.length, 0);
});

test('空气运球：低置信度不触发', () => {
  const det = new ActionDetector(motionCfg);
  const samples = downwardSamples().map((s) => ({ ...s, handConfidence: 0.3 }));
  assert.equal(feed(det, samples).length, 0);
});

test('空气运球：Pose 回退默认禁止触发', () => {
  const det = new ActionDetector(motionCfg);
  const samples = downwardSamples().map((s) => ({ ...s, source: 'pose_wrist_fallback', handConfidence: 0.95 }));
  assert.equal(feed(det, samples).length, 0);
});

test('空气运球：允许回退时仍需达到动作置信度', () => {
  const cfg = JSON.parse(JSON.stringify(motionCfg));
  cfg.tracking.allow_pose_fallback_actions = true;
  cfg.tracking.min_action_confidence = 0.55;
  const det = new ActionDetector(cfg);
  const samples = downwardSamples().map((s) => ({ ...s, source: 'pose_wrist_fallback', handConfidence: 0.6, poseConfidence: 0.95 }));
  const events = feed(det, samples);
  assert.equal(events.length, 1);
  assert.equal(events[0].source, 'pose_wrist_fallback');
});

test('空气运球：非持球状态不触发', () => {
  const det = new ActionDetector(motionCfg);
  const samples = downwardSamples().map((s) => ({ ...s, state: 'DRIBBLING' }));
  assert.equal(feed(det, samples).length, 0);
});

function shotSamples({ y0 = 0.58, y1 = 0.30, steps = 10, elbowStart = 100, elbowEnd = 170, upSpeed = null } = {}) {
  const out = [];
  for (let i = 0; i < steps; i += 1) {
    const k = i / (steps - 1);
    const y = y0 + (y1 - y0) * k;
    const vy = upSpeed ?? ((y1 - y0) / ((steps - 1) * 0.033));
    out.push({ y, vy, elbow: elbowStart + (elbowEnd - elbowStart) * k });
  }
  return out;
}

test('空气投篮：向上速度 + 肘部伸展触发 SHOT', () => {
  const det = new ActionDetector(motionCfg);
  const events = feed(det, shotSamples());
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'SHOT');
  assert.ok(events[0].features.elbow_extension_delta_deg >= motionCfg.actions.shot.min_elbow_extension_delta_deg);
  assert.ok(events[0].features.upward_wrist_speed >= motionCfg.actions.shot.min_upward_wrist_speed);
});

test('空气投篮：肘部没有伸展（仅抬手）不触发', () => {
  const det = new ActionDetector(motionCfg);
  const events = feed(det, shotSamples({ elbowStart: 150, elbowEnd: 155 }));
  assert.equal(events.length, 0);
});

test('空气投篮：向上速度不足不触发', () => {
  const det = new ActionDetector(motionCfg);
  const events = feed(det, shotSamples({ upSpeed: 0.4 }));
  assert.equal(events.length, 0);
});

test('空气投篮：向上位移不足不触发', () => {
  const det = new ActionDetector(motionCfg);
  const events = feed(det, shotSamples({ y0: 0.5, y1: 0.46, steps: 4 }));
  assert.equal(events.length, 0);
});

test('冷却时间内不重复触发', () => {
  const det = new ActionDetector(motionCfg);
  const first = feed(det, shotSamples(), 0);
  assert.equal(first.length, 1);
  const second = feed(det, shotSamples(), 200); // < cooldown 700ms
  assert.equal(second.length, 0);
});

test('未检测到手部时不触发', () => {
  const det = new ActionDetector(motionCfg);
  const frame = makeFeatureFrame({ includeHand: false, now: 0 });
  assert.equal(det.process(frame, { dominant: 'Right', state: 'BALL_ATTACHED', now: 0 }), null);
});

test('动作事件透传 3D 特征（手腕高度、3D 肘角、伸展度）', () => {
  const det = new ActionDetector(motionCfg);
  const samples = downwardSamples({ from: 0.52, to: 0.80, steps: 7 }).map((s, i) => ({
    ...s,
    world: true,
    heightM: 0.3 - i * 0.06,
    elbow3d: 128.5,
    extension: 0.72,
  }));
  const events = feed(det, samples);
  assert.equal(events.length, 1);
  const f = events[0].features;
  assert.equal(f.world_available, true);
  assert.ok(f.wrist_height_m <= 0.3 && f.wrist_height_m >= -0.06, `height=${f.wrist_height_m}`);
  assert.equal(f.elbow_angle_3d_deg, 128.5);
  assert.equal(f.arm_extension, 0.72);

  // 无 3D 时回退为 0/false，不抛错
  const det2 = new ActionDetector(motionCfg);
  const ev2 = feed(det2, downwardSamples({ from: 0.52, to: 0.80, steps: 7 }));
  assert.equal(ev2[0].features.world_available, false);
  assert.equal(ev2[0].features.wrist_height_m, 0);
  assert.equal(ev2[0].features.elbow_angle_3d_deg, 0);
});
