import * as T from '../../vendor/three.module.js';

// Human rig used by the 3D player. Units are metres in player-root space,
// with the ground at y = 0 and the athlete facing +Z. The player stands in
// the rear third of the stage so the ball (z ~ 0) is in front of the torso.
export const BASE_Z = -0.46;

export const DIM = Object.freeze({
  totalHeight: 1.95,
  hipsY: 1.0,
  spineY: 1.145,
  chestY: 1.36,
  neckY: 1.60,
  headY: 1.695,
  shoulderX: 0.212,
  shoulderY: 1.535,
  upperArm: 0.345,
  forearm: 0.305,
  hand: 0.185,
  hipJointX: 0.094,
  hipJointY: 0.965,
  kneeY: 0.515,
  ankleY: 0.088,
  thigh: 0.45,
  shin: 0.427,
});

// Bone order is also the skin-index order. Keep it stable: geometry builders
// address bones by these indices.
export const BONE_ORDER = [
  'hips', 'spine', 'chest', 'neck', 'head',
  'upperArmL', 'forearmL', 'handL',
  'upperArmR', 'forearmR', 'handR',
  'thighL', 'shinL', 'footL',
  'thighR', 'shinR', 'footR',
];
export const BONE_INDEX = Object.freeze(Object.fromEntries(BONE_ORDER.map((n, i) => [n, i])));

const S = BASE_Z;
const upperArmDir = s => new T.Vector3(s * 0.17, -1, 0.02).normalize();
const forearmDir = s => new T.Vector3(s * 0.10, -1, 0.10).normalize();
const handDir = s => new T.Vector3(s * 0.04, -0.99, 0.12).normalize();

/**
 * Build the rest skeleton. Rest pose: upright A-pose, arms hanging slightly
 * away from the torso, feet flat and pointing forward.
 */
export function createRig() {
  const rest = {
    hips: new T.Vector3(0, DIM.hipsY, S),
    spine: new T.Vector3(0, DIM.spineY, S),
    chest: new T.Vector3(0, DIM.chestY, S),
    neck: new T.Vector3(0, DIM.neckY, S),
    head: new T.Vector3(0, DIM.headY, S),
  };
  const dirs = { upperArm: {}, forearm: {}, hand: {}, thigh: {}, shin: {}, foot: {} };

  for (const key of ['L', 'R']) {
    const s = key === 'L' ? -1 : 1;
    const shoulder = new T.Vector3(s * DIM.shoulderX, DIM.shoulderY, S);
    const du = upperArmDir(s);
    const elbow = shoulder.clone().addScaledVector(du, DIM.upperArm);
    const df = forearmDir(s);
    const wrist = elbow.clone().addScaledVector(df, DIM.forearm);
    dirs.upperArm[key] = du;
    dirs.forearm[key] = df;
    dirs.hand[key] = handDir(s);
    rest[`upperArm${key}`] = shoulder;
    rest[`forearm${key}`] = elbow;
    rest[`hand${key}`] = wrist;

    const hipJoint = new T.Vector3(s * DIM.hipJointX, DIM.hipJointY, S);
    const knee = new T.Vector3(s * 0.098, DIM.kneeY, S + 0.004);
    const ankle = new T.Vector3(s * 0.103, DIM.ankleY, S + 0.004);
    dirs.thigh[key] = knee.clone().sub(hipJoint).normalize();
    dirs.shin[key] = ankle.clone().sub(knee).normalize();
    dirs.foot[key] = new T.Vector3(s * 0.20, 0, 1).normalize();
    rest[`thigh${key}`] = hipJoint;
    rest[`shin${key}`] = knee;
    rest[`foot${key}`] = ankle;
  }

  const parents = {
    hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck',
    upperArmL: 'chest', forearmL: 'upperArmL', handL: 'forearmL',
    upperArmR: 'chest', forearmR: 'upperArmR', handR: 'forearmR',
    thighL: 'hips', shinL: 'thighL', footL: 'shinL',
    thighR: 'hips', shinR: 'thighR', footR: 'shinR',
  };

  const root = new T.Group();
  root.name = 'athlete-rig';
  const bones = {};
  const list = [];
  for (const name of BONE_ORDER) {
    const bone = new T.Bone();
    bone.name = name;
    const parentName = parents[name];
    if (parentName) {
      bone.position.copy(rest[name]).sub(rest[parentName]);
      bones[parentName].add(bone);
    } else {
      bone.position.copy(rest[name]);
      root.add(bone);
    }
    bones[name] = bone;
    list.push(bone);
  }
  root.updateMatrixWorld(true);
  const skeleton = new T.Skeleton(list);
  return { root, bones, list, rest, dirs, skeleton };
}

/** Neuro-muscular bounds used to keep poses plausible while playing. */
export const LIMITS = Object.freeze({
  elbowMaxBend: 2.55,
  kneeMaxBend: 2.45,
  torsoLean: [-0.25, 0.75],
  headPitch: [-0.55, 0.6],
  headYaw: [-0.75, 0.75],
});

export function clampPitch(v) {
  return Math.min(LIMITS.torsoLean[1], Math.max(LIMITS.torsoLean[0], v));
}
