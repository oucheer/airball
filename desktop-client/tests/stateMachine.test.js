import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MotionStateMachine, STATES } from '../web/src/motion/stateMachine.js';
import { DEFAULT_CONFIG } from '../web/src/core/config.js';

function readyMachine() {
  const m = new MotionStateMachine(DEFAULT_CONFIG.motion);
  m.cameraStarted(1);
  m.personDetected(2);
  m.requestCalibration(3);
  m.calibrationSucceeded(4);
  assert.equal(m.state, STATES.READY);
  return m;
}

test('初始状态 NO_CAMERA，摄像头/人体/校准/训练主流程', () => {
  const m = new MotionStateMachine(DEFAULT_CONFIG.motion);
  assert.equal(m.state, STATES.NO_CAMERA);
  assert.equal(m.cameraStarted(1), true);
  assert.equal(m.state, STATES.NO_PERSON);
  assert.equal(m.personDetected(2), true);
  assert.equal(m.state, STATES.TRACKING);
  assert.equal(m.requestCalibration(3), true);
  assert.equal(m.state, STATES.CALIBRATING);
  assert.equal(m.calibrationSucceeded(4), true);
  assert.equal(m.state, STATES.READY);
  assert.equal(m.calibrated, true);
  assert.equal(m.startTraining(5), true);
  assert.equal(m.state, STATES.BALL_ATTACHED);
  assert.equal(m.trainingActive, true);
  assert.equal(m.isInputEnabled(), true);
  assert.equal(m.dribbleStarted(6), true);
  assert.equal(m.state, STATES.DRIBBLING);
  assert.equal(m.ballReattached(7), true);
  assert.equal(m.state, STATES.BALL_ATTACHED);
  assert.equal(m.shotReleased(8), true);
  assert.equal(m.state, STATES.BALL_IN_FLIGHT);
  assert.equal(m.isInputEnabled(), false);
  assert.equal(m.ballScored(9), true);
  assert.equal(m.state, STATES.SCORED);
  assert.equal(m.ballReset(10), true);
  assert.equal(m.state, STATES.BALL_ATTACHED);
  assert.equal(m.endTraining(11), true);
  assert.equal(m.state, STATES.READY);
  assert.equal(m.trainingActive, false);
});

test('非法转换被拒绝并记录', () => {
  const m = new MotionStateMachine(DEFAULT_CONFIG.motion);
  assert.equal(m.dribbleStarted(1), false); // NO_CAMERA → DRIBBLING 非法
  assert.equal(m.state, STATES.NO_CAMERA);
  assert.ok(m.history.some((h) => h.type === 'ILLEGAL_TRANSITION'));
  assert.equal(m.ballScored(2), false);
});

test('未校准时不能开始训练', () => {
  const m = new MotionStateMachine(DEFAULT_CONFIG.motion);
  m.cameraStarted(1);
  m.personDetected(2);
  assert.equal(m.startTraining(3), false);
  assert.equal(m.state, STATES.TRACKING);
});

test('追踪丢失：持球状态进入 TRACKING_LOST，恢复后重新持球', () => {
  const m = readyMachine();
  m.startTraining(5);
  assert.equal(m.trackingLostEvent(6, { reason: 'timeout' }), true);
  assert.equal(m.state, STATES.TRACKING_LOST);
  assert.equal(m.isInputEnabled(), false);
  // 恢复
  assert.equal(m.trackingRecovered(7, { calibrated: true, trainingActive: true }), true);
  assert.equal(m.state, STATES.BALL_ATTACHED);
  assert.equal(m.trainingActive, true);
});

test('追踪丢失：球在飞行时物理继续，仅禁用输入', () => {
  const m = readyMachine();
  m.startTraining(5);
  m.shotReleased(6);
  assert.equal(m.state, STATES.BALL_IN_FLIGHT);
  const changed = m.trackingLostEvent(7, { reason: 'timeout' });
  assert.equal(changed, false);
  assert.equal(m.state, STATES.BALL_IN_FLIGHT);
  assert.equal(m.trackingLost, true);
  assert.equal(m.ballScored(8), true);
  assert.equal(m.ballReset(9), true);
  assert.equal(m.state, STATES.TRACKING_LOST);
});

test('暂停/继续回到暂停前状态', () => {
  const m = readyMachine();
  m.startTraining(5);
  m.dribbleStarted(6);
  assert.equal(m.pause(7), true);
  assert.equal(m.state, STATES.PAUSED);
  assert.equal(m.isInputEnabled(), false);
  assert.equal(m.pausedFrom, STATES.DRIBBLING);
  assert.equal(m.resume(8), true);
  assert.equal(m.state, STATES.DRIBBLING);
});

test('投篮命中后重置：训练已结束则回到 READY', () => {
  const m = readyMachine();
  m.startTraining(5);
  m.shotReleased(6);
  m.ballMissed(7, { reason: 'floor_contact' });
  assert.equal(m.state, STATES.MISSED);
  m.trainingActive = false;
  assert.equal(m.ballReset(8), true);
  assert.equal(m.state, STATES.READY);
});

test('运球超时重置回到 BALL_ATTACHED', () => {
  const m = readyMachine();
  m.startTraining(5);
  m.dribbleStarted(6);
  assert.equal(m.dribbleTimedOut(7), true);
  assert.equal(m.state, STATES.BALL_ATTACHED);
});

test('校准失败回到 TRACKING', () => {
  const m = new MotionStateMachine(DEFAULT_CONFIG.motion);
  m.cameraStarted(1);
  m.personDetected(2);
  m.requestCalibration(3);
  assert.equal(m.calibrationFailed('UNSTABLE_STANCE', 4), true);
  assert.equal(m.state, STATES.TRACKING);
  assert.equal(m.calibrationActive, false);
});

test('摄像头停止后回到 NO_CAMERA 并清理训练状态', () => {
  const m = readyMachine();
  m.startTraining(5);
  assert.equal(m.cameraStopped(6), true);
  assert.equal(m.state, STATES.NO_CAMERA);
  assert.equal(m.trainingActive, false);
});

test('错误状态与恢复', () => {
  const m = readyMachine();
  assert.equal(m.error({ error_code: 'WS_CONNECTION_LOST' }, 5), true);
  assert.equal(m.state, STATES.ERROR);
  assert.equal(m.recoverFromError(6), true);
  assert.equal(m.state, STATES.NO_PERSON);
});

test('状态变化回调记录 from/to/reason', () => {
  const events = [];
  const m = new MotionStateMachine(DEFAULT_CONFIG.motion, { onChange: (e) => events.push(e) });
  m.cameraStarted(1);
  assert.equal(events.length, 1);
  assert.deepEqual([events[0].from, events[0].to, events[0].reason], ['NO_CAMERA', 'NO_PERSON', 'camera_ready']);
});
