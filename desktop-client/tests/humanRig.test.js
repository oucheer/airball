import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from '../web/vendor/three.module.js';
import { BONE_INDEX, BONE_ORDER, DIM, createRig } from '../web/src/interaction/humanRig.js';

test('human rig has a 17-bone hierarchy with stable skin indices', () => {
  const rig = createRig();
  assert.equal(rig.list.length, 17);
  assert.deepEqual(BONE_ORDER.map(n => rig.bones[n].name), BONE_ORDER);
  for (const [name, index] of Object.entries(BONE_INDEX)) assert.equal(rig.list[index].name, name);
  // hierarchy: hips -> spine -> chest -> neck -> head, limbs hang from chest / hips
  assert.equal(rig.bones.chest.parent.name, 'spine');
  assert.equal(rig.bones.neck.parent.name, 'chest');
  assert.equal(rig.bones.head.parent.name, 'neck');
  assert.equal(rig.bones.upperArmL.parent.name, 'chest');
  assert.equal(rig.bones.forearmL.parent.name, 'upperArmL');
  assert.equal(rig.bones.handR.parent.name, 'forearmR');
  assert.equal(rig.bones.thighL.parent.name, 'hips');
  assert.equal(rig.bones.shinL.parent.name, 'thighL');
  assert.equal(rig.bones.footR.parent.name, 'shinR');
});

test('rest pose has human proportions and consistent bone lengths', () => {
  const rig = createRig();
  rig.root.updateMatrixWorld(true);
  const pos = name => rig.bones[name].getWorldPosition(new Vector3());
  for (const key of ['L', 'R']) {
    const s = key === 'L' ? -1 : 1;
    const upper = pos(`upperArm${key}`), elbow = pos(`forearm${key}`), wrist = pos(`hand${key}`);
    assert.ok(Math.abs(upper.distanceTo(elbow) - DIM.upperArm) < 1e-5);
    assert.ok(Math.abs(elbow.distanceTo(wrist) - DIM.forearm) < 1e-5);
    // arms hang outward from the torso, not inside it
    assert.ok(upper.x * s > 0.19 && wrist.x * s > upper.x * s);
    const hip = pos(`thigh${key}`), knee = pos(`shin${key}`), ankle = pos(`foot${key}`);
    // thigh/shin rest positions have a few mm of lateral and forward offset
    assert.ok(Math.abs(hip.distanceTo(knee) - DIM.thigh) < 2e-3);
    assert.ok(Math.abs(knee.distanceTo(ankle) - DIM.shin) < 2e-3);
    assert.ok(Math.abs(knee.y - DIM.kneeY) < 1e-5);
    assert.ok(Math.abs(ankle.y - DIM.ankleY) < 1e-5);
    assert.ok(hip.x * s > 0 && ankle.x * s > 0);
  }
  const head = pos('head'), foot = pos('footL'), hips = pos('hips');
  // standing height: ankle joint + shoe thickness to hair top ~ 1.95 m
  assert.ok(hips.y > 0.97 && hips.y < 1.02);
  assert.ok(head.y - foot.y > 1.5);
  assert.ok(DIM.totalHeight / (DIM.headY + 0.2) < 9.2, 'roughly 8-head athletic proportions');
});
