import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PhysicsWorld } from '../web/src/basketball/physicsWorld.js';
import { BasketballController, BALL_STATES } from '../web/src/basketball/basketballController.js';
import { mapReleaseVelocity } from '../web/src/mapping/shotVector.js';
import { DEFAULT_CONFIG } from '../web/src/core/config.js';

function setup() {
  const cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG.basketball));
  const clock = { t: 0 };
  const physics = new PhysicsWorld(cfg);
  const events = [];
  const ctrl = new BasketballController({
    config: cfg,
    physics,
    now: () => clock.t,
    onEvent: (e) => events.push(e),
  });
  const advance = (seconds, opts = {}) => {
    const steps = Math.round(seconds * 60);
    for (let i = 0; i < steps; i += 1) {
      clock.t += 1000 / 60;
      ctrl.update(1 / 60, opts);
    }
  };
  return { cfg, physics, ctrl, events, advance, clock };
}

test('物理世界包含地面、篮筐分段碰撞体、篮板与篮球 Rigidbody', () => {
  const { physics, cfg } = setup();
  assert.ok(physics.floorBody);
  assert.equal(physics.rimBodies.length, cfg.hoop.rim_segments);
  assert.ok(physics.backboardBody);
  assert.ok(physics.ballBody);
  assert.equal(physics.ballBody.type, 4); // CANNON.Body.KINEMATIC = 4
  assert.ok(Math.abs(physics.ballRadius - cfg.ball.radius) < 1e-9);
});

test('持球跟随：平滑靠近锚点且受最大速度限制，不瞬移', () => {
  const { ctrl, physics, advance } = setup();
  ctrl.attachTo({ x: 0, y: 1.15, z: 0 }, 'test');
  const farAnchor = { x: 1.0, y: 1.8, z: 0 };
  advance(1 / 60, { anchor: farAnchor, anchorValid: true });
  const p1 = physics.ballBody.position;
  // 单帧移动不超过 max_speed * dt
  assert.ok(Math.hypot(p1.x - 0, p1.y - 1.15, p1.z - 0) <= 12 * (1 / 60) + 1e-6);
  advance(1.2, { anchor: farAnchor, anchorValid: true });
  const p2 = physics.ballBody.position;
  assert.ok(Math.hypot(p2.x - farAnchor.x, p2.y - farAnchor.y, p2.z - farAnchor.z) < 0.05);
});

test('持球跟随：锚点无效时保持最后位置，不盲目跟随', () => {
  const { ctrl, physics, advance } = setup();
  ctrl.attachTo({ x: 0.2, y: 1.2, z: 0 }, 'test');
  const before = { ...physics.ballBody.position };
  advance(0.5, { anchor: { x: 2, y: 2, z: 0 }, anchorValid: false });
  const after = physics.ballBody.position;
  assert.ok(Math.hypot(after.x - before.x, after.y - before.y, after.z - before.z) < 1e-6);
});

test('空气运球：释放后物理下落、碰撞地面反弹，并在回到手部区域后重新附着', () => {
  const { ctrl, physics, events, advance } = setup();
  const anchor = { x: 0, y: 0.8, z: 0 };
  ctrl.attachTo({ x: 0, y: 1.3, z: 0 }, 'test');
  const ok = ctrl.beginDribble([0, 1.2], anchor);
  assert.equal(ok, true);
  assert.equal(ctrl.state, BALL_STATES.DRIBBLING);
  const body = physics.ballBody;
  assert.equal(body.type, 1); // DYNAMIC
  assert.ok(body.velocity.y < 0);

  let minY = Infinity;
  let bounced = false;
  let reattached = false;
  for (let i = 0; i < 180; i += 1) {
    advance(1 / 60, { anchor, anchorValid: true, autoReattach: false });
    minY = Math.min(minY, body.position.y);
    if (body.velocity.y > 0.5) bounced = true;
    if (ctrl.state === BALL_STATES.ATTACHED) {
      reattached = true;
      break;
    }
  }
  // 球确实下落到接近地面并反弹（不是预设动画）
  assert.ok(minY < 0.25, `minY=${minY}`);
  assert.equal(bounced, true);
  assert.equal(reattached, true);
  const attachEvt = events.filter((e) => e.type === 'ATTACHED').pop();
  assert.equal(attachEvt.detail.reason, 'reacquired');
});

test('空气运球：球未回到接球区域时超时重置回锚点', () => {
  const { ctrl, advance, physics } = setup();
  const anchor = { x: 0, y: 1.4, z: 0 };
  ctrl.attachTo(anchor, 'test');
  ctrl.beginDribble([0, 1.0], anchor);
  // 手部锚点始终很高（球反弹不到），应超时重置
  advance(4.2, { anchor, anchorValid: true, autoReattach: false });
  assert.equal(ctrl.state, BALL_STATES.ATTACHED);
  assert.ok(Math.abs(physics.ballBody.position.y - 1.4) < 0.05);
});

test('空气投篮：正确释放向量进入物理飞行并命中', () => {
  const { ctrl, physics, events, advance, cfg } = setup();
  const anchor = { x: 0, y: 1.6, z: 0 };
  ctrl.attachTo(anchor, 'test');
  const v = mapReleaseVelocity({ wrist_velocity_2d: [0, -1.8], palm_velocity_2d: [0, -1.8] }, cfg.shot);
  assert.equal(ctrl.release(v), true);
  assert.equal(ctrl.state, BALL_STATES.IN_FLIGHT);
  assert.equal(physics.ballBody.type, 1);
  // 球必须真实离开手部锚点飞行（不是跟随）
  advance(0.3, { anchor, anchorValid: true, autoReattach: false });
  assert.ok(physics.ballBody.position.z > 1.0);
  let scored = false;
  for (let i = 0; i < 200 && !scored; i += 1) {
    advance(1 / 60, { anchor, anchorValid: true, autoReattach: false });
    if (ctrl.state === BALL_STATES.SCORED) scored = true;
  }
  assert.equal(scored, true);
  const scoreEvt = events.find((e) => e.type === 'SCORED');
  assert.ok(scoreEvt);
  assert.ok(scoreEvt.detail.horizontal_offset <= cfg.hoop.score_radius);
  assert.ok(events.some((e) => e.type === 'SHOT_RELEASE'));
});

test('空气投篮：横向偏差过大不会命中（未命中原因可查）', () => {
  const { ctrl, events, advance, cfg } = setup();
  const anchor = { x: 0, y: 1.6, z: 0 };
  ctrl.attachTo(anchor, 'test');
  const v = mapReleaseVelocity({ wrist_velocity_2d: [2.5, -1.8], palm_velocity_2d: [2.5, -1.8] }, cfg.shot);
  ctrl.release(v);
  for (let i = 0; i < 240 && ctrl.state === BALL_STATES.IN_FLIGHT; i += 1) {
    advance(1 / 60, { anchor, anchorValid: true, autoReattach: false });
  }
  assert.equal(ctrl.state, BALL_STATES.MISSED);
  const missEvt = events.find((e) => e.type === 'MISSED');
  assert.ok(missEvt);
  assert.ok(['floor_contact', 'out_of_bounds', 'timeout'].includes(missEvt.detail.reason));
  assert.equal(events.some((e) => e.type === 'SCORED'), false);
});

test('空气投篮：出手过弱不会命中', () => {
  const { ctrl, advance, cfg } = setup();
  const anchor = { x: 0, y: 1.2, z: 0 };
  ctrl.attachTo(anchor, 'test');
  const v = mapReleaseVelocity({ wrist_velocity_2d: [0, -0.1], palm_velocity_2d: [0, -0.1] }, cfg.shot);
  ctrl.release(v);
  for (let i = 0; i < 240 && ctrl.state === BALL_STATES.IN_FLIGHT; i += 1) {
    advance(1 / 60, { anchor, anchorValid: true, autoReattach: false });
  }
  assert.equal(ctrl.state, BALL_STATES.MISSED);
});

test('投篮释放速度受最大发射速度与球体最大速度限制', () => {
  const { ctrl, physics, cfg } = setup();
  ctrl.attachTo({ x: 0, y: 1.5, z: 0 }, 'test');
  ctrl.release({ x: 100, y: 100, z: 100 });
  const speed = physics.ballBody.velocity.length();
  assert.ok(speed <= Math.min(cfg.shot.max_launch_speed, cfg.ball.max_speed) + 1e-6);
});

test('命中/未命中后在重置延迟且允许重接时重新附着', () => {
  const { ctrl, events, advance, cfg } = setup();
  const anchor = { x: 0.2, y: 1.3, z: 0 };
  ctrl.attachTo({ x: 0, y: 1.6, z: 0 }, 'test');
  ctrl.release(mapReleaseVelocity({ wrist_velocity_2d: [0, -1.8], palm_velocity_2d: [0, -1.8] }, cfg.shot));
  for (let i = 0; i < 200 && ctrl.state !== BALL_STATES.SCORED; i += 1) {
    advance(1 / 60, { anchor, anchorValid: true, autoReattach: true });
  }
  assert.equal(ctrl.state, BALL_STATES.SCORED);
  advance((cfg.shot.reset_delay_ms + 100) / 1000, { anchor, anchorValid: true, autoReattach: true });
  assert.equal(ctrl.state, BALL_STATES.ATTACHED);
  const evt = events.filter((e) => e.type === 'ATTACHED').pop();
  assert.equal(evt.detail.reason, 'reset_after_result');
});

test('附着时球不会陷入地面以下', () => {
  const { ctrl, physics, advance } = setup();
  ctrl.attachTo({ x: 0, y: -5, z: 0 }, 'low');
  advance(0.3, { anchor: { x: 0, y: -5, z: 0 }, anchorValid: true });
  assert.ok(physics.ballBody.position.y >= physics.ballRadius + 0.1);
});

test('getDebugState 返回球坐标、速度、状态与触发原因', () => {
  const { ctrl } = setup();
  ctrl.attachTo({ x: 0, y: 1.2, z: 0 }, 'debug');
  const dbg = ctrl.getDebugState();
  assert.equal(dbg.state, BALL_STATES.ATTACHED);
  assert.ok(dbg.position && dbg.velocity && typeof dbg.speed === 'number');
  assert.equal(dbg.lastTriggerReason, 'debug');
});
