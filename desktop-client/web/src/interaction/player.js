import * as T from '../../vendor/three.module.js';
import { BASE_Z, DIM, createRig } from './humanRig.js';
import { buildHumanBody } from './humanBody.js';
import { disposeHumanTextures } from './humanTextures.js';
import { loadAthlete } from './athleteBody.js';

const V = T.Vector3;
const Q = T.Quaternion;
const E = T.Euler;
const up = new V(0, 1, 0);
const clamp = T.MathUtils.clamp;
const TAU = Math.PI * 2;

// Work in the player's rear view (+Z forward). Camera mirroring is already
// applied by the vision service; only the presentation space changes here.
export const viewSign = frame => frame?.image?.mirrored === false ? 1 : -1;
export const toView = (p, sign) => new V(sign * p.x, p.y, p.z);

export function solveLimb(root, target, pole, upper, lower) {
  const axis = target.clone().sub(root);
  const d = clamp(axis.length(), Math.abs(upper - lower) + 0.005, upper + lower - 0.002);
  if (axis.lengthSq() < 1e-8) axis.set(0, -1, 0);
  axis.normalize();
  const normal = pole.clone().addScaledVector(axis, -pole.dot(axis));
  if (normal.lengthSq() < 0.0001) normal.crossVectors(axis, Math.abs(axis.x) > 0.9 ? up : new V(1, 0, 0));
  const reach = (upper ** 2 - lower ** 2 + d ** 2) / (2 * d);
  const joint = root.clone().addScaledVector(axis, reach)
    .addScaledVector(normal.normalize(), Math.sqrt(Math.max(0, upper ** 2 - reach ** 2)));
  return { joint, end: root.clone().addScaledVector(axis, d) };
}

/**
 * Full-body athlete driven by a hierarchical skinned skeleton.
 *
 * Skeleton (bones in humanRig.js):
 *   hips -> spine -> chest -> neck -> head
 *   chest -> upperArm{L,R} -> forearm{L,R} -> hand{L,R}
 *   hips  -> thigh{L,R}   -> shin{L,R}     -> foot{L,R}
 *
 * The torso is posed from shoulder/hip landmarks, both arms and both legs are
 * solved with two-bone IK against anatomical bone lengths, hands orient toward
 * the ball, the head tracks the ball, and feet stay planted while the pelvis
 * drops into a crouch or rises into a jump.
 */
export class Player {
  constructor(scene, env = null) {
    this.root = new T.Group();
    this.root.name = 'player';
    scene.add(this.root);
    this.rig = createRig();
    this.root.add(this.rig.root);
    // Procedural body renders immediately; the realistic MPFB mesh replaces it
    // as soon as the GLB resolves (fallback stays if loading fails).
    const { mats, shadows } = buildHumanBody(this.rig, scene, env);
    this.fallbackParts = [];
    this.rig.root.traverse(obj => { if (obj.isMesh) this.fallbackParts.push(obj); });
    this.mats = mats;
    this.shadows = shadows;
    this.athlete = null;
    loadAthlete(this.rig, this.root, env).then(athlete => {
      this.athlete = athlete;
      this._dropFallback();
    }).catch(err => {
      console.warn('[player] realistic athlete GLB unavailable, keeping procedural body:', err?.message || err);
    });

    // Kept as a proxy for diagnostics / tests: follows the chest bone.
    this.torso = new T.Object3D();
    this.torso.name = 'torso-probe';
    this.root.add(this.torso);

    this.time = 0;
    this.bend = this.follow = this.shift = this.roll = this.yaw = 0;
    this.armState = [-1, 1].map(s => ({
      side: s,
      key: s < 0 ? 'L' : 'R',
      wristTarget: new V(s * 0.30, 0.98, BASE_Z + 0.10),
      pole: new V(s * 0.42, -1.0, -0.55),
    }));
    this._tmp = {
      a: new V(), b: new V(), c: new V(), d: new V(),
      qA: new Q(), qB: new Q(), qC: new Q(), qD: new Q(), qE: new Q(), qF: new Q(), qG: new Q(),
      e: new E(),
    };
    this.resetPose();
  }

  _dropFallback() {
    for (const part of this.fallbackParts) {
      part.parent?.remove(part);
      part.geometry?.dispose();
      for (const mat of Array.isArray(part.material) ? part.material : [part.material]) mat?.dispose?.();
    }
    this.fallbackParts = [];
    disposeHumanTextures();
  }

  resetPose() {
    this.update(0, new V(0, 1.0, BASE_Z + 0.15), { state: 'IDLE', frame: null, tracked: false, side: -1 });
  }

  /**
   * Project a landmark relative to the shoulder landmark into player space
   * (metres), using torso width as the scale reference.
   */
  _project(pose, index, point, out) {
    const width = this._poseWidth;
    const flip = this._flip;
    return out.set(
      flip * (point.x - pose[index].x) * 0.42 / width,
      (pose[index].y - point.y) * 0.38 / width,
      clamp(((pose[index].z ?? 0) - (point.z ?? 0)) * 0.24 / width, -0.22, 0.42),
    );
  }

  update(dt, ball, data) {
    this.time += dt;
    const { frame, state, side, tracked } = data;
    const pose = tracked ? frame?.pose_landmarks : null;
    const visible = i => pose?.[i] && (pose[i].visibility ?? 1) > 0.35;
    const shoulders = visible(11) && visible(12);
    const width = shoulders ? Math.max(0.1, Math.abs(pose[12].x - pose[11].x)) : 1;
    this._poseWidth = width;
    const k = 1 - Math.exp(-dt * 15);
    const follow = state === 'IN_FLIGHT';
    const bounce = state === 'DRIBBLING';
    const hold = state === 'ATTACHED';
    const gather = hold && Math.abs(ball.x) < 0.4;
    const mapBend = bounce ? 0.19 : hold ? clamp((1.18 - ball.y) * 0.59, 0, 0.4) + (gather ? 0.09 : 0) : -0.035;

    this.bend += (mapBend - this.bend) * k;
    this.follow += (Number(follow) - this.follow) * k;
    const flip = this._flip = viewSign(frame);
    const torsoOffset = shoulders && visible(23) && visible(24)
      ? flip * (pose[12].x + pose[11].x - pose[23].x - pose[24].x) * 0.16 / width : 0;
    const sway = Math.sin(this.time * 1.48) * 0.012;
    this.shift += (clamp((hold ? ball.x : 0) * 0.12 + torsoOffset, -0.16, 0.16) + sway - this.shift) * k;
    this.roll += ((shoulders ? clamp((pose[12].y - pose[11].y) / width, -0.32, 0.32) : 0) - this.roll) * k;
    this.yaw += ((shoulders ? clamp(((pose[11].z ?? 0) - (pose[12].z ?? 0)) / width, -0.45, 0.45) : 0) - this.yaw) * k;

    const { bones, dirs, root: rigRoot } = this.rig;
    const t = this._tmp;

    // ---- Pelvis & spine: crouch, lean, breathing, lateral weight shift ----
    const bend = Math.max(0, this.bend);
    const lift = this.follow * 0.12;
    const breathe = Math.sin(this.time * 1.7) * 0.007;
    const pitch = clamp(0.055 + bend * 1.45 + breathe, -0.2, 0.8);
    const hipY = DIM.hipsY - 0.008 - bend * 0.93 + lift + Math.sin(this.time * 2.6) * 0.004;
    const hipZ = BASE_Z - bend * 0.09;
    const hips = bones.hips;
    hips.position.set(this.shift, hipY, hipZ);
    hips.quaternion.setFromEuler(t.e.set(pitch * 0.28, this.yaw * 0.35, this.roll * 0.30, 'YXZ'));
    bones.spine.quaternion.setFromEuler(t.e.set(pitch * 0.34, this.yaw * 0.32, this.roll * 0.33, 'YXZ'));
    bones.chest.quaternion.setFromEuler(t.e.set(pitch * 0.38, this.yaw * 0.33, this.roll * 0.37, 'YXZ'));
    this.root.updateMatrixWorld(true);

    const hipsQ = hips.quaternion;
    const chestQ = bones.chest.getWorldQuaternion(new Q());

    // ---- Legs: planted feet, knees follow pelvis drop, toes lift on a jump ----
    const R = this.rig.rest;
    for (const { side: s, key } of this.armState) {
      const thigh = bones[`thigh${key}`], shin = bones[`shin${key}`], foot = bones[`foot${key}`];
      thigh.getWorldPosition(t.a); // hip joint follows the pelvis
      const ankle = t.b.set(
        s * 0.136 + this.shift * 0.08,
        DIM.ankleY + lift * 0.55,
        R[`foot${key}`].z + (s === side ? 0.048 : -0.012),
      );
      const { joint: knee, end } = solveLimb(t.a, ankle, t.c.set(s * 0.24, 0.05, 1), DIM.thigh, DIM.shin);
      t.d.copy(knee).sub(t.a).normalize();
      t.qA.setFromUnitVectors(dirs.thigh[key], t.d);
      // thigh local = hips^-1 * thigh world
      thigh.quaternion.copy(t.qB.copy(hipsQ).invert()).multiply(t.qA);
      t.d.copy(end).sub(knee).normalize();
      t.qF.setFromUnitVectors(dirs.shin[key], t.d);
      // shin local = thighWorld^-1 * shinWorld
      shin.quaternion.copy(t.qG.copy(t.qA).invert()).multiply(t.qF);
      // Foot stays flat and forward on the floor, points down while airborne.
      const footDir = t.c.set(s * 0.20, -0.50 * this.follow, 1).normalize();
      t.qC.setFromUnitVectors(dirs.foot[key], footDir);
      foot.quaternion.copy(t.qG.copy(t.qF).invert()).multiply(t.qC);

      // Keep the contact shadow under the actual foot.
      const shadow = this.shadows.feet[s < 0 ? 0 : 1];
      shadow.position.set(end.x, 0.005, end.z + 0.06);
      shadow.scale.set(0.62 * (1 - 0.3 * this.follow), 1, 1);
    }

    // ---- Arms: two-bone IK with landmark retargeting, ball contact & shot follow-through ----
    const chestQInv = t.qE.copy(chestQ).invert();
    for (const arm of this.armState) {
      const s = arm.side, key = arm.key;
      const upper = bones[`upperArm${key}`], fore = bones[`forearm${key}`], hand = bones[`hand${key}`];
      upper.getWorldPosition(t.a); // shoulder joint follows the chest
      const start = t.a;
      const dominant = s === side;
      const landmarkIndex = s < 0 ? 12 : 11;
      const target = t.b.copy(start).add(t.c.set(s * 0.075, -0.50, 0.085));
      const pole = t.c.set(s * 0.44, -1.0, -0.52);
      if (pose && visible(landmarkIndex) && visible(landmarkIndex + 4)) {
        target.copy(start).add(this._project(pose, landmarkIndex, pose[landmarkIndex + 4], t.d));
        target.z += 0.22;
        if (visible(landmarkIndex + 2)) {
          pole.addScaledVector(this._project(pose, landmarkIndex, pose[landmarkIndex + 2], t.d), 2.2);
        }
      }
      const supporting = gather && Math.abs(ball.x) < 0.28;
      const touching = hold && (dominant || supporting);
      const press = !gather && ball.y < 1.27;
      if (touching) {
        target.copy(ball).add(t.d.set(s * (press ? 0.045 : 0.096), press ? 0.12 : -0.052, -0.069));
      } else if (bounce && dominant) {
        target.set(ball.x, Math.max(0.68, Math.min(1.05, ball.y + 0.19)), -0.045);
      } else if (this.follow > 0.01) {
        if (dominant) t.d.set(s * 0.125, 2.19, 0.014);
        else t.d.set(s * 0.175, 1.97, 0.020); // guide hand stays slightly lower
        target.lerp(t.d, this.follow);
      }
      // Smooth free-arm targets; keep hand-to-ball contact exact.
      if (touching) arm.wristTarget.copy(target);
      else arm.wristTarget.lerp(target, k);
      arm.pole.lerp(pole, k);
      target.copy(arm.wristTarget);

      const { joint: elbow, end } = solveLimb(start, target, arm.pole, DIM.upperArm, DIM.forearm);
      t.d.copy(elbow).sub(start).normalize();
      t.qA.setFromUnitVectors(dirs.upperArm[key], t.d); // upper arm world
      upper.quaternion.copy(t.qB.copy(chestQInv)).multiply(t.qA);
      t.qF.copy(t.qA).invert(); // upper-arm inverse
      t.d.copy(end).sub(elbow).normalize();
      t.qB.setFromUnitVectors(dirs.forearm[key], t.d); // forearm world
      fore.quaternion.copy(t.qF).multiply(t.qB);
      t.qG.copy(t.qB).invert(); // forearm inverse

      // Hand: fingers wrap toward the ball when handling, flex on follow-through.
      const contactBall = touching || (bounce && dominant);
      if (contactBall) {
        t.d.copy(ball).sub(end);
        if (t.d.lengthSq() < 1e-6) t.d.copy(dirs.forearm[key]);
        t.d.normalize();
        t.qD.setFromUnitVectors(dirs.hand[key], t.d);
      } else {
        t.qD.copy(t.qB); // relaxed: continue along the forearm
        if (this.follow > 0.01) {
          // Gooseneck wrist snap after release.
          t.d.copy(dirs.forearm[key]).lerp(t.c.set(s * 0.05, -0.35, 1).normalize(), 0.7 * this.follow).normalize();
          t.qD.setFromUnitVectors(dirs.hand[key], t.d);
        }
      }
      hand.quaternion.copy(t.qG).multiply(t.qD);
    }

    // ---- Neck & head: look toward the ball, clamp within cervical range ----
    const headPos = t.a.set(0, DIM.headY + 0.105 + lift, BASE_Z + 0.02);
    t.b.copy(ball).sub(headPos);
    const yawH = clamp(Math.atan2(t.b.x, Math.max(0.2, t.b.z)), -0.65, 0.65);
    const pitchH = clamp(-Math.atan2(t.b.y, Math.hypot(t.b.x, t.b.z)), -0.4, 0.42);
    bones.neck.quaternion.setFromEuler(t.e.set(pitchH * 0.36, yawH * 0.42, 0, 'YXZ'));
    bones.head.quaternion.setFromEuler(t.e.set(pitchH * 0.46, yawH * 0.50, 0, 'YXZ'));

    rigRoot.updateMatrixWorld(true);
    this.athlete?.sync();
    bones.chest.getWorldPosition(this.torso.position);
    this.shadows.shade.position.set(this.shift * 0.6, 0.004, BASE_Z + 0.02);
    this.shadows.shade.scale.set(0.92 * (1 - 0.25 * this.follow), 0.62 * (1 - 0.2 * this.follow), 1);
  }
}
