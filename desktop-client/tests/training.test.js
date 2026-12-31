import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TrainingSession, TRAINING_MODES } from '../web/src/training/trainingSession.js';

function makeSession() {
  const clock = { t: 0, wall: 1_700_000_000_000 };
  const s = new TrainingSession({ now: () => clock.t, wallNow: () => clock.wall });
  return { s, clock };
}

test('训练会话：开始/暂停/继续/结束与有效时长', () => {
  const { s, clock } = makeSession();
  assert.equal(s.status, 'idle');
  assert.equal(s.start(TRAINING_MODES.SHOOTING), true);
  assert.equal(s.status, 'running');
  clock.t = 5000;
  assert.equal(s.pause(), true);
  assert.equal(s.status, 'paused');
  clock.t = 9000; // 暂停期间不计时
  assert.equal(s.resume(), true);
  clock.t = 11000;
  assert.equal(s.end(), true);
  assert.equal(s.status, 'ended');
  assert.equal(s.elapsedSec(), 7);
  assert.equal(s.end(), false);
});

test('训练会话：计数与摘要字段', () => {
  const { s, clock } = makeSession();
  s.start(TRAINING_MODES.SHOOTING);
  s.recordDribble();
  s.recordShot();
  s.recordScore();
  s.recordShot();
  s.recordMiss();
  s.addFrame({ trackingValid: true, handValid: true });
  s.addFrame({ trackingValid: true, handValid: false });
  s.addFrame({ trackingValid: false, handValid: false });
  s.addFrame({ trackingValid: true, handValid: true });
  clock.t = 60000;
  s.end();
  const summary = s.summary({ performance: { render_fps: 60 }, calibration: { dominant_hand: 'Right', center_x: 0.5, center_y: 0.6, half_width: 0.4, half_height: 0.6, shoulder_width: 0.3 } });
  assert.equal(summary.mode, TRAINING_MODES.SHOOTING);
  assert.equal(summary.status, 'ended');
  assert.equal(summary.dribbles, 1);
  assert.equal(summary.shots, 2);
  assert.equal(summary.makes, 1);
  assert.equal(summary.misses, 1);
  assert.equal(summary.accuracy, 0.5);
  assert.equal(summary.tracking_quality, 0.75);
  assert.equal(summary.duration_sec, 60);
  assert.equal(summary.performance.render_fps, 60);
  assert.equal(summary.calibration.dominant_hand, 'Right');
  assert.ok(summary.started_at && summary.ended_at);
  assert.equal(summary.simulated, false);
});

test('训练会话：无出手时命中率为 null', () => {
  const { s } = makeSession();
  s.start(TRAINING_MODES.DRIBBLE);
  s.recordDribble();
  s.recordDribble();
  const summary = s.summary();
  assert.equal(summary.accuracy, null);
  assert.equal(summary.dribbles, 2);
  assert.equal(summary.shots, 0);
});

test('训练会话：标记模拟数据来源', () => {
  const { s } = makeSession();
  s.start(TRAINING_MODES.DRIBBLE, { simulated: true });
  const summary = s.summary();
  assert.equal(summary.simulated, true);
});

test('训练会话：记录出手 3D 动作分与摘要汇总', () => {
  const { s } = makeSession();
  s.start(TRAINING_MODES.SHOOTING);
  s.recordShot({
    available: true,
    score: 82,
    level: '优秀',
    metrics: { wrist_height_m: 0.7, elbow_angle_3d_deg: 150, arm_extension: 0.93 },
    tips: [],
  });
  s.recordShot({
    available: true,
    score: 60,
    level: '一般',
    metrics: { wrist_height_m: 0.5, elbow_angle_3d_deg: 130, arm_extension: 0.85 },
    tips: ['手臂伸展不足：出手后保持“压腕”跟随动作'],
  });
  s.recordShot({ available: false, score: null, metrics: null });
  assert.equal(s.shots, 3);
  assert.equal(s.shotFormStats().samples, 2);
  const live = s.liveStats();
  assert.ok(typeof live.form_score === 'number' && live.form_score > 0);
  const summary = s.summary();
  assert.ok(summary.shot_form);
  assert.equal(summary.shot_form.samples, 2);
  assert.ok(Math.abs(summary.shot_form.avg_wrist_height_m - 0.6) < 1e-9);
  assert.ok(Math.abs(summary.shot_form.avg_elbow_angle_3d_deg - 140) < 1e-9);
  // 平均：手高 0.6 → 0.7，肘角 140 → 1，伸展 0.89 → 0.971 → 87
  assert.equal(summary.shot_form.score, 87);
  assert.equal(summary.shot_form.level, '优秀');
});

test('训练会话：无 3D 出手数据时 shot_form 为 null', () => {
  const { s } = makeSession();
  s.start(TRAINING_MODES.SHOOTING);
  s.recordShot();
  const summary = s.summary();
  assert.equal(summary.shot_form, null);
  assert.equal(s.liveStats().form_score, null);
});


test('训练会话：出手后峰值评估替换最近一次出手的动作分', () => {
  const { s } = makeSession();
  s.start(TRAINING_MODES.SHOOTING);
  s.recordShot({ available: false });
  assert.equal(s.shotFormStats(), null);
  const peak = {
    available: true,
    score: 74,
    level: '良好',
    metrics: { wrist_height_m: 0.62, elbow_angle_3d_deg: 138, arm_extension: 0.88 },
    tips: [],
  };
  assert.equal(s.updateLastShotForm(peak), true);
  assert.equal(s.shotFormStats().samples, 1);
  // 汇总按平均指标重算：0.4*0.74 + 0.3*0.967 + 0.3*0.943 ≈ 0.87
  assert.equal(s.shotFormStats().score, 87);
  assert.equal(s.shotForms[0].score, 74);
  // 非 3D 结果不会覆盖
  assert.equal(s.updateLastShotForm({ available: false }), false);
  // 没有待更新槽位时返回 false
  const { s: s2 } = makeSession();
  assert.equal(s2.updateLastShotForm(peak), false);
});
