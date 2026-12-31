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
  // Anthropometric ratios of the MPFB athlete (1.95 m): the hip joint sits a
  // little above mid-height, shoulders around 80 %, head base near 92 %.
  assert.ok(hips.y / DIM.totalHeight > 0.52 && hips.y / DIM.totalHeight < 0.57);
  assert.ok(DIM.shoulderY / DIM.totalHeight > 0.78 && DIM.shoulderY / DIM.totalHeight < 0.84);
  assert.ok(DIM.kneeY / DIM.totalHeight > 0.26 && DIM.kneeY / DIM.totalHeight < 0.31);
  assert.ok(head.y - foot.y > 1.6);
  assert.ok(DIM.headY / DIM.totalHeight > 0.90 && DIM.headY / DIM.totalHeight < 0.94);
  // left/right symmetry of the rest skeleton
  assert.ok(Math.abs(pos('upperArmL').x + pos('upperArmR').x) < 1e-6);
  assert.ok(Math.abs(pos('footL').x + pos('footR').x) < 1e-6);
});

test('rest directions are unit length and mirror-symmetric', () => {
  const rig = createRig();
  for (const [seg, dirs] of Object.entries(rig.dirs)) {
    for (const key of ['L', 'R']) {
      const d = dirs[key];
      assert.ok(Math.abs(d.length() - 1) < 1e-4, `${seg}.${key} must be a unit vector`);
    }
    const l = dirs.L, r = dirs.R;
    // mirrored across X; Y and Z components are shared
    assert.ok(Math.abs(l.x + r.x) < 1e-4, `${seg} X mirror`);
    assert.ok(Math.abs(l.y - r.y) < 1e-4 && Math.abs(l.z - r.z) < 1e-4, `${seg} YZ shared`);
  }
});
