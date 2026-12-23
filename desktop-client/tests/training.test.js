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
