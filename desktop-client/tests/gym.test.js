import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from '../web/vendor/three.module.js';
import { DEFAULT_CONFIG } from '../web/src/core/config.js';
import { PhysicsWorld } from '../web/src/basketball/physicsWorld.js';
import { solveLimb, viewSign, toView } from '../web/src/interaction/player.js';
import { TrainingCamera } from '../web/src/interaction/camera.js';
import { NetMotion } from '../web/src/interaction/hoop.js';
import { buildSimFrame } from '../web/src/sim/simulatedSource.js';

const cfg = DEFAULT_CONFIG.basketball;
const rim = new Vector3(...cfg.hoop.rim_center);

test('arm IK preserves both bone lengths and the bend side even at reach limits', () => {
  const root = new Vector3(0, 1.5, 0);
  for (const y of [0, 1.1, 1.5, 3]) {
    const target = new Vector3(0, y, 0);
    const { joint, end } = solveLimb(root, target, new Vector3(1, 0, 0), 0.36, 0.406);
    assert.ok(Math.abs(root.distanceTo(joint) - 0.36) < 1e-6);
    assert.ok(Math.abs(joint.distanceTo(end) - 0.406) < 1e-6);
    assert.ok(joint.x > 0);
    if (y === 1.1) assert.ok(end.distanceTo(target) < 1e-6);
    if (y === 1.5) assert.ok(end.distanceTo(target) < 0.06);
  }
});

test('left and right landmarks map to opposite sides in the rear view, independent of preview mirroring', () => {
  for (const dominant of ['Left', 'Right']) {
    const frame = buildSimFrame(3.2, { dominant });
    const left = dominant === 'Left';
    const wrist = frame.pose_landmarks[left ? 15 : 16];
    assert.equal(wrist.x, frame.features.hands[dominant].wrist.x);
    const p = new Vector3(wrist.x - 0.5, 1, 0);
    const rear = toView(p, viewSign(frame));
    assert.equal(Math.sign(rear.x), left ? 1 : -1);
    frame.image.mirrored = false;
    p.x *= -1;
    assert.deepEqual(toView(p, viewSign(frame)), rear);
  }
});

test('cannon impacts identify the actual surface, without duplicate rim events', () => {
  for (const [kind, start, velocity] of [
    ['floor', [0, 0.4, 0], [0, -3, 0]],
    ['rim', [cfg.hoop.rim_radius, rim.y + 0.4, rim.z], [0, -3, 0]],
    ['backboard', [0.5, rim.y + 0.4, cfg.hoop.backboard_z - 0.4], [0, 0, 3]],
  ]) {
    const world = new PhysicsWorld(cfg);
    const hits = [];
    world.onImpact = e => hits.push(e);
    world.setBallDynamic();
    world.ballBody.position.set(...start);
    world.ballBody.velocity.set(...velocity);
    for (let i = 0; i < 16; i++) world.step(1 / 120);
    assert.deepEqual(hits.map(h => h.kind), [kind]);
    assert.ok(hits[0].speed > 2);
  }
});

test('swish, rim and board trigger separate damped responses', () => {
  for (const [kind, key] of [['score', 'stretch'], ['rim', 'pitch'], ['backboard', 'shake']]) {
    const motion = new NetMotion();
    motion.hit(kind, 5, -0.14);
    motion.step(0.02);
    for (const k of ['stretch', 'pitch', 'shake']) {
      assert.equal(Math.abs(motion[k]) > 0.001, key === k);
    }
    if (kind === 'rim') assert.ok(motion.sway < 0);
    motion.step(1.6);
    assert.ok(Math.abs(motion[key]) < 0.0001);
  }
});

test('intro ends once, shot framing retains rim and ball, fixed camera stays still', () => {
  for (const aspect of [16 / 9, 390 / 844]) {
    const camera = new TrainingCamera();
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    const ball = new Vector3(0, 3.65, 1.6);
    camera.update(1, ball, 'ATTACHED', false, -1);
    assert.ok(camera.entering);
    camera.update(1.5, ball, 'ATTACHED', false, -1);
    assert.ok(!camera.entering);
    const home = camera.position.clone();
    camera.update(0.3, ball, 'IN_FLIGHT', false, -1);
    assert.ok(camera.position.z > home.z && camera.lift > 0);
    camera.updateMatrixWorld();
    for (const point of [ball, rim]) {
      const ndc = point.clone().project(camera);
      assert.ok(ndc.toArray().every(v => Math.abs(v) < 1));
    }
    camera.update(0.5, ball, 'SCORED', true, -1);
    assert.deepEqual(camera.position, home);
    const q = camera.quaternion.clone();
    camera.update(1, ball, 'IN_FLIGHT', true, -1);
    assert.ok(camera.quaternion.equals(q));
  }
});
