import * as T from '../../vendor/three.module.js';
import { DIRS, REST, TOTAL_HEIGHT } from './athleteShape.js';

// Human rig used by the 3D player. Units are metres in player-root space,
// with the ground at y = 0 and the athlete facing +Z. The player stands in
// the rear third of the stage so the ball (z ~ 0) is in front of the torso.
//
// The rest pose (athleteShape.js) is generated from the MPFB/MakeHuman
// game_engine skeleton of the realistic athlete mesh, so the skinned GLB and
// this IK rig share identical joint positions and rest directions.
export const BASE_Z = -0.46;

const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const rest = Object.freeze(Object.fromEntries(
  Object.entries(REST).map(([k, v]) => [k, Object.freeze(new T.Vector3(v[0], v[1], v[2]))]),
));

export const DIM = Object.freeze({
  totalHeight: TOTAL_HEIGHT,
  hipsY: REST.hips[1],
  spineY: REST.spine[1],
  chestY: REST.chest[1],
  neckY: REST.neck[1],
  headY: REST.head[1],
  shoulderX: Math.abs(REST.upperArmL[0]),
  shoulderY: REST.upperArmL[1],
  upperArm: len(REST.upperArmL, REST.forearmL),
  forearm: len(REST.forearmL, REST.handL),
  hand: 0.2,
  hipJointX: Math.abs(REST.thighL[0]),
  hipJointY: REST.thighL[1],
  kneeY: REST.shinL[1],
  ankleY: REST.footL[1],
  thigh: len(REST.thighL, REST.shinL),
  shin: len(REST.shinL, REST.footL),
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

/** Rest direction (unit vector) of each limb segment for a side key. */
export function restDirs() {
  const v = a => new T.Vector3(a[0], a[1], a[2]);
  const dirs = { upperArm: {}, forearm: {}, hand: {}, thigh: {}, shin: {}, foot: {} };
  for (const key of ['L', 'R']) {
    dirs.upperArm[key] = v(DIRS.upperArm[key]);
    dirs.forearm[key] = v(DIRS.forearm[key]);
    dirs.hand[key] = v(DIRS.hand[key]);
    dirs.thigh[key] = v(DIRS.thigh[key]);
    dirs.shin[key] = v(DIRS.shin[key]);
    dirs.foot[key] = v(DIRS.foot[key]);
  }
  return dirs;
}

const PARENTS = {
  hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck',
  upperArmL: 'chest', forearmL: 'upperArmL', handL: 'forearmL',
  upperArmR: 'chest', forearmR: 'upperArmR', handR: 'forearmR',
  thighL: 'hips', shinL: 'thighL', footL: 'shinL',
  thighR: 'hips', shinR: 'thighR', footR: 'shinR',
};

/**
 * Build the rest skeleton from the athlete joints. Rest pose: the MakeHuman
 * A-pose captured by the MPFB export (arms angled down/out, feet planted).
 */
export function createRig() {
  const dirs = restDirs();
  const root = new T.Group();
  root.name = 'athlete-rig';
  const bones = {};
  const list = [];
  for (const name of BONE_ORDER) {
    const bone = new T.Bone();
    bone.name = name;
    const parentName = PARENTS[name];
    const pos = new T.Vector3().copy(rest[name]);
    if (parentName) {
      pos.sub(rest[parentName]);
      bones[parentName].add(bone);
    } else {
      root.add(bone);
    }
    bone.position.copy(pos);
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
