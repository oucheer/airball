import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InteractionEngine } from '../web/src/core/engine.js';
import { PhysicsWorld } from '../web/src/basketball/physicsWorld.js';
import { STATES } from '../web/src/motion/stateMachine.js';
import { DEFAULT_CONFIG } from '../web/src/core/config.js';
import { buildSimFrame, SIM_FPS } from '../web/src/sim/simulatedSource.js';

function makeEngine(dominant = 'Right') {
  const cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  const clock = { t: 0 };
  const physics = new PhysicsWorld(cfg.basketball);
  const events = [];
  const engine = new InteractionEngine({
    config: cfg,
    physics,
    now: () => clock.t,
    onEvent: (type, payload) => events.push({ type, payload }),
  });
  engine.setDominantHand(dominant);
  const run = (seconds, { onFrame = null, dt = 1 / SIM_FPS } = {}) => {
    const steps = Math.round(seconds / dt);
    for (let i = 0; i < steps; i += 1) {
      clock.t += dt * 1000;
      const phase = ((clock.t / 1000) % 8.0);
      const frame = buildSimFrame(phase, { frameId: engine.frameCount + 1, nowMs: clock.t, dominant });
      if (onFrame) onFrame(engine, clock.t, frame);
      engine.processFrame(frame, clock.t);
      engine.updatePhysics(dt, clock.t);
    }
  };
  return { cfg, clock, physics, engine, events, run };
}

test('左手模拟训练：飞行中暂停超过超时时间，恢复后继续原投篮', () => {
  const { engine, run, clock } = makeEngine('Left');
  engine.onCameraStarted(0);
  run(0.1);
  engine.startCalibration(clock.t);
  run(3);
  assert.equal(engine.profile.dominant_hand, 'Left');
  assert.ok(engine.startTraining(clock.t, 'SHOOTING'));
  run(3.95);
  assert.equal(engine.machine.state, STATES.BALL_IN_FLIGHT);
  assert.ok(engine.pauseResume(clock.t));
  const before = engine.controller.getRenderState();
  const elapsed = engine.training.elapsedSec();
  run(8);
  assert.deepEqual(engine.controller.getRenderState(), before);
  assert.equal(engine.training.elapsedSec(), elapsed);
  assert.ok(engine.pauseResume(clock.t));
  run(1);
  assert.equal(engine.training.shots, 1);
  assert.equal(engine.training.makes, 1);
  assert.equal(engine.training.streak, 1);
});

test('模拟数据端到端：校准成功 → 运球触发与重接 → 投篮命中 → 训练统计', () => {
  const { engine, events, run, clock } = makeEngine();
  engine.onCameraStarted(0);
  run(0.1);
  assert.ok([STATES.TRACKING, STATES.READY].includes(engine.machine.state));

  // 校准（站立采样 + 举起优势手校验）
  assert.equal(engine.startCalibration(clock.t), true);
  assert.equal(engine.machine.state, STATES.CALIBRATING);
  run(3.0);
  assert.equal(engine.machine.state, STATES.READY, `events=${JSON.stringify(events.filter((e) => e.type.startsWith('CALIBRATION')))}`);
  assert.ok(engine.profile);
  assert.ok(engine.profile.half_width > 0.25);

  // 进入定点投篮训练
  assert.equal(engine.startTraining(clock.t, 'SHOOTING'), true);
  assert.equal(engine.machine.state, STATES.BALL_ATTACHED);

  // 跑完一个完整周期（到 9.5s），包含两次运球与一次投篮
  run(6.5);
  const summary = engine.training.liveStats();
  assert.equal(summary.dribbles, 2, `dribbles=${summary.dribbles} state=${engine.machine.state}`);
  assert.equal(summary.shots, 1, `shots=${summary.shots} state=${engine.machine.state}`);
  assert.equal(summary.makes + summary.misses, 1);
  assert.equal(summary.makes, 1, `模拟投篮应命中（makes=${summary.makes}, misses=${summary.misses}）`);
  assert.ok(summary.accuracy === 1);
  assert.ok(events.some((e) => e.type === 'ACTION' && e.payload.type === 'DRIBBLE'));
  assert.ok(events.some((e) => e.type === 'ACTION' && e.payload.type === 'SHOT'));
  assert.ok(events.some((e) => e.type === 'SCORED'));
  assert.ok(events.some((e) => e.type === 'BALL_REATTACHED'));
  assert.equal(engine.simulated, true);

  // 结束训练，回到 READY
  engine.endTraining(clock.t);
  assert.equal(engine.machine.state, STATES.READY);
  assert.equal(engine.training.status, 'ended');
});

test('训练中手部丢失超过阈值 → TRACKING_LOST，恢复后重新持球', () => {
  const { engine, run, clock } = makeEngine();
  engine.onCameraStarted(0);
  run(0.1);
  engine.startCalibration(clock.t);
  run(3.0);
  engine.startTraining(clock.t, 'DRIBBLE');
  run(0.05);
  assert.ok([STATES.BALL_ATTACHED, STATES.DRIBBLING].includes(engine.machine.state));

  // 连续 1.2s 无手部
  const frame = buildSimFrame(0.5, { frameId: 9999, nowMs: clock.t });
  frame.hands = [];
  frame.features.hands = {};
  frame.tracking.right_hand_detected = false;
  for (let i = 0; i < 36; i += 1) {
    clock.t += 1000 / 30;
    engine.processFrame(frame, clock.t);
    engine.updatePhysics(1 / 30, clock.t);
  }
  assert.equal(engine.machine.state, STATES.TRACKING_LOST);
  assert.equal(engine.machine.isInputEnabled(), false);

  // 恢复：手部回来并稳定 → 重新进入训练持球流程
  run(0.5);
  assert.ok([STATES.BALL_ATTACHED, STATES.DRIBBLING].includes(engine.machine.state), `state=${engine.machine.state}`);
  assert.equal(engine.training.isActive, true);
});

test('未校准时不能开始训练', () => {
  const { engine, run, clock } = makeEngine();
  engine.onCameraStarted(0);
  run(0.1);
  assert.equal(engine.startTraining(clock.t, 'DRIBBLE'), false);
});

test('运球模式下投篮动作不释放篮球；重置篮球回到虚拟持球', () => {
  const { engine, run, clock } = makeEngine();
  engine.onCameraStarted(0);
  run(0.1);
  engine.startCalibration(clock.t);
  run(3.0);
  engine.startTraining(clock.t, 'DRIBBLE');
  // 运行到第一次运球后
  run(3.4);
  const stateAfter = engine.machine.state;
  assert.ok([STATES.BALL_ATTACHED, STATES.DRIBBLING].includes(stateAfter));
  // 继续到投篮动作区间（5.45-5.66s）：DRIBBLE 模式不统计出手
  run(2.5);
  assert.equal(engine.training.liveStats().shots, 0);
  assert.equal(engine.resetBall(clock.t) !== false || engine.machine.state === STATES.BALL_ATTACHED, true);
});

test('摄像头停止结束训练并回到 NO_CAMERA', () => {
  const { engine, run, clock } = makeEngine();
  engine.onCameraStarted(0);
  run(0.1);
  engine.startCalibration(clock.t);
  run(3.0);
  engine.startTraining(clock.t, 'DRIBBLE');
  engine.onCameraStopped(clock.t);
  assert.equal(engine.machine.state, STATES.NO_CAMERA);
  assert.equal(engine.training.isActive, false);
});

test('模拟帧带 3D 世界坐标与 3D 特征，投篮事件记录出手手腕高度', () => {
  const phase = 6.86;
  const frame = buildSimFrame(phase, { frameId: 1, nowMs: 6860, dominant: 'Right' });
  assert.equal(frame.pose_world_landmarks.length, 33);
  assert.equal(frame.hands[0].world_landmarks.length, 21);
  assert.equal(frame.features.world_available, true);
  assert.ok(frame.features.wrist_height_m > 0.3, `release height ${frame.features.wrist_height_m}`);
  assert.ok(frame.features.elbow_angle_3d_deg > 90);
  assert.ok(frame.features.arm_extension > 0.7);
  // 髋中点为世界坐标原点附近
  const hipsY = (frame.pose_world_landmarks[23].y + frame.pose_world_landmarks[24].y) / 2;
  assert.ok(Math.abs(hipsY) < 1e-6);

  const { engine, events, run, clock } = makeEngine();
  engine.onCameraStarted(0);
  run(0.1);
  engine.startCalibration(clock.t);
  run(3);
  assert.ok(engine.startTraining(clock.t, 'SHOOTING'));
  run(4);
  const shot = events.find((e) => e.type === 'ACTION' && e.payload?.type === 'SHOT');
  assert.ok(shot, 'shot event expected');
  assert.equal(shot.payload.features.world_available, true);
  assert.ok(shot.payload.features.wrist_height_m > 0.05, `wrist_height_m=${shot.payload.features.wrist_height_m}`);
  assert.ok(shot.payload.features.elbow_angle_3d_deg > 0);
});

test('模拟投篮事件带出手质量评分并汇总进训练摘要', () => {
  const { engine, events, run, clock } = makeEngine();
  engine.onCameraStarted(0);
  run(0.1);
  engine.startCalibration(clock.t);
  run(3);
  assert.ok(engine.startTraining(clock.t, 'SHOOTING'));
  run(4);
  const shot = events.find((e) => e.type === 'ACTION' && e.payload?.type === 'SHOT');
  assert.ok(shot, 'shot event expected');
  const instant = shot.payload.shotForm;
  assert.ok(instant && instant.available, 'shotForm should be available with simulated 3D');
  assert.ok(instant.score > 0 && instant.score <= 100, `score=${instant.score}`);
  // 出手后短窗口峰值采集：定分事件应到达，且动作分不低于触发瞬间
  run(0.7);
  const scored = events.find((e) => e.type === 'SHOT_FORM');
  assert.ok(scored, 'SHOT_FORM event expected after capture window');
  const form = scored.payload.form;
  assert.equal(form.available, true);
  assert.ok(form.score >= instant.score, `peak score ${form.score} < instant ${instant.score}`);
  assert.ok(form.metrics.wrist_height_m >= instant.metrics.wrist_height_m);
  const stats = engine.training.shotFormStats();
  assert.ok(stats && stats.samples >= 1);
  assert.equal(stats.score, form.score);
  assert.ok(stats.avg_wrist_height_m > 0.3);
  assert.equal(engine.training.liveStats().form_score, stats.score);
  assert.equal(engine.lastAction.shotForm.score, form.score);
  const summary = engine.training.summary();
  assert.ok(summary.shot_form && summary.shot_form.samples >= 1);
});
