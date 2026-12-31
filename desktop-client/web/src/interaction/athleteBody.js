import * as T from '../../vendor/three.module.js';
import { GLTFLoader } from '../../vendor/GLTFLoader.js';
import { BONE_ORDER } from './humanRig.js';

// Realistic athlete mesh built with MPFB2 (MakeHuman game_engine skeleton).
// The GLB rest pose is identical to the IK rig in humanRig.js, so every frame
// we copy each engine bone's pose onto the matching GLB bone.
export const ATHLETE_URL = new URL('../../assets/athlete/athlete.glb', import.meta.url).href;

// engine bone -> MakeHuman game_engine bone ("L" in the engine is -X; MakeHuman
// names by the character's own side, hence the mirrored suffixes).
export const ATHLETE_BONE_MAP = Object.freeze({
  hips: 'pelvis',
  spine: 'spine_01',
  chest: 'spine_03',
  neck: 'neck_01',
  head: 'head',
  upperArmL: 'upperarm_r', forearmL: 'lowerarm_r', handL: 'hand_r',
  upperArmR: 'upperarm_l', forearmR: 'lowerarm_l', handR: 'hand_l',
  thighL: 'thigh_r', shinL: 'calf_r', footL: 'foot_r',
  thighR: 'thigh_l', shinR: 'calf_l', footR: 'foot_l',
});

function tuneMaterial(mat, env) {
  if (!mat) return;
  if (env && 'envMap' in mat) {
    mat.envMap = env;
    mat.envMapIntensity = 0.3;
  }
  if (/hair/i.test(mat.name)) {
    // Hair cards: cut out the alpha and render both sides.
    mat.transparent = false;
    mat.alphaTest = 0.35;
    mat.depthWrite = true;
    mat.side = T.DoubleSide;
    mat.roughness = 0.65;
    if (env) mat.envMapIntensity = 0.25;
  } else if (/brow|lash/i.test(mat.name)) {
    // Soft eyebrow / eyelash strokes need a low cut-off so they survive alphaTest.
    mat.transparent = false;
    mat.alphaTest = 0.12;
    mat.depthWrite = true;
    mat.side = T.DoubleSide;
    mat.roughness = 0.75;
    if (env) mat.envMapIntensity = 0.15;
  } else if (/eye/i.test(mat.name)) {
    mat.roughness = 0.16;
    mat.metalness = 0;
    if (env) mat.envMapIntensity = 0.55;
  } else if (/shoes/i.test(mat.name)) {
    if (env) mat.envMapIntensity = 0.4;
  } else if (/skin/i.test(mat.name)) {
    if (env) mat.envMapIntensity = 0.28;
  } else if (/jersey|shorts/i.test(mat.name)) {
    if (env) mat.envMapIntensity = 0.18;
  }
  mat.needsUpdate = true;
}

/**
 * Build the runtime adapter for a loaded athlete GLB.
 * @returns {{root: T.Object3D, meshes: T.SkinnedMesh[], sync: () => void, dispose: () => void}}
 */
export function createAthlete(gltf, rig, parent, env = null) {
  const root = gltf.scene;
  root.name = 'athlete-glb';
  parent.add(root);
  root.updateMatrixWorld(true);

  const boneNodes = {};
  const meshes = [];
  root.traverse(o => {
    if (o.isBone) boneNodes[o.name] = o;
    if (o.isSkinnedMesh) {
      meshes.push(o);
      o.frustumCulled = false;
      o.castShadow = true;
      o.receiveShadow = false;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach(m => tuneMaterial(m, env));
    }
  });

  const bones = {};
  const restQ = {};
  const missing = [];
  for (const name of BONE_ORDER) {
    const g = boneNodes[ATHLETE_BONE_MAP[name]];
    if (!g) { missing.push(ATHLETE_BONE_MAP[name]); continue; }
    bones[name] = g;
    restQ[name] = g.getWorldQuaternion(new T.Quaternion());
  }
  if (missing.length) console.warn('[athlete] missing bones:', missing.join(', '));

  const engineBones = rig.bones;
  const qE = new T.Quaternion();
  const qP = new T.Quaternion();
  const qT = new T.Quaternion();
  const p = new T.Vector3();

  function sync() {
    for (const name of BONE_ORDER) {
      const g = bones[name];
      if (!g) continue;
      engineBones[name].getWorldQuaternion(qE);
      qT.copy(qE).multiply(restQ[name]);
      g.parent.updateWorldMatrix(true, false);
      g.parent.getWorldQuaternion(qP);
      g.quaternion.copy(qP.invert()).multiply(qT);
      if (name === 'hips') {
        engineBones[name].getWorldPosition(p);
        g.parent.worldToLocal(p);
        g.position.copy(p);
      }
      g.updateMatrixWorld(true);
    }
  }

  function dispose() {
    root.traverse(o => {
      if (!o.isMesh) return;
      o.geometry?.dispose();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        for (const v of Object.values(m)) if (v?.isTexture) v.dispose();
        m?.dispose();
      }
    });
    parent.remove(root);
  }

  sync();
  return { root, meshes, bones, sync, dispose };
}

/**
 * Load the athlete GLB asynchronously and attach it under `parent`.
 * @returns {Promise<ReturnType<typeof createAthlete>>}
 */
export function loadAthlete(rig, parent, env = null) {
  const loader = new GLTFLoader();
  return new Promise((resolve, reject) => {
    loader.load(
      ATHLETE_URL,
      gltf => {
        try {
          resolve(createAthlete(gltf, rig, parent, env));
        } catch (err) {
          reject(err);
        }
      },
      undefined,
      reject,
    );
  });
}
