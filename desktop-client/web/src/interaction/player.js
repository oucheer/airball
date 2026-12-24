import * as T from '../../vendor/three.module.js';
import { canvasMap, contact, material, mesh } from './materials.js';

const V = T.Vector3;
const up = new V(0, 1, 0);
const clamp = T.MathUtils.clamp;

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

function uniform(short) {
  const map = canvasMap(1024, 512, c => {
    c.fillStyle = '#17191f';
    c.fillRect(0, 0, 1024, 512);
    for (let i = 0; i < 1024; i += 5) {
      c.fillStyle = `rgba(255,255,255,${0.028 + Math.cos(i * 0.083) * 0.022})`;
      c.fillRect(i, 0, 5, 512);
    }
    c.fillStyle = '#ff5613';
    for (const x of [256, 768]) c.fillRect(x - 18, 0, 36, 512);
    c.fillRect(0, short ? 454 : 0, 1024, short ? 19 : 14);
    c.fillStyle = '#f8f6ef';
    if (short) c.fillRect(0, 481, 1024, 7);
    else {
      c.textAlign = 'center';
      c.font = 'bold 44px Arial';
      c.fillText('AIRBALL', 512, 108, 201);
      c.font = '900 211px Arial Black, Arial';
      c.strokeStyle = '#ff6025';
      c.lineWidth = 10;
      c.strokeText('07', 512, 334, 237);
      c.fillText('07', 512, 334, 237);
    }
  });
  return new T.MeshStandardMaterial({ map, roughness: 0.86 });
}

function profile(parent, mat, rows, depth = 1, folds = 0) {
  const geo = new T.LatheGeometry(rows.map(([y, radius]) => new T.Vector2(radius, y)), 48);
  const { position, uv } = geo.attributes;
  for (let i = 0; i < position.count; i++) {
    const v = position.getY(i);
    const u = uv.getX(i);
    const wave = 1 + folds * (Math.sin(u * Math.PI * 26 + v * 2) + 0.4 * Math.cos(u * Math.PI * 42));
    position.setXYZ(i, position.getX(i) * wave, v, position.getZ(i) * depth * wave);
    uv.setY(i, v);
  }
  geo.computeVertexNormals();
  return mesh(parent, geo, mat);
}

function segment(m, from, to) {
  m.position.copy(from);
  const axis = to.clone().sub(from);
  m.scale.y = axis.length();
  m.quaternion.setFromUnitVectors(up, axis.normalize());
}

export class Player {
  constructor(scene) {
    const root = new T.Group();
    scene.add(root);
    const skin = material(0xa76041, 0.66);
    const hair = material(0x1b1514, 0.9);
    const white = material(0xfdfaf6);
    const accent = material(0xff5411);
    const black = material(0x15171a);
    const shorts = uniform(true);
    const sphere = new T.SphereGeometry(1, 24, 16);
    const oval = (parent, mat, x, y, z, w, h, d) => {
      const m = mesh(parent, sphere, mat, x, y, z);
      m.scale.set(w, h, d);
      return m;
    };
    this.torso = new T.Group();
    root.add(this.torso);
    const top = profile(this.torso, uniform(false), [[0, 0], [0.01, 0.19], [0.13, 0.18], [0.21, 0.196],
      [0.38, 0.18], [0.64, 0.208], [0.8, 0.216], [0.93, 0.186], [1, 0.09], [1, 0]], 0.66, 0.017);
    top.scale.y = 0.655;
    const waist = profile(this.torso, black, [[0, 0], [0.06, 0.184], [0.55, 0.222], [1, 0.181]], 0.69, 0.018);
    waist.scale.y = 0.203;
    waist.position.y = -0.14;
    oval(this.torso, skin, 0, 0.674, 0.01, 0.082, 0.14, 0.078);
    oval(this.torso, accent, 0, 0.646, 0, 0.109, 0.021, 0.085);
    oval(this.torso, skin, 0, 0.849, 0.025, 0.112, 0.159, 0.129);
    oval(this.torso, hair, 0, 0.899, 0.007, 0.117, 0.13, 0.134);
    oval(this.torso, hair, 0, 0.958, 0.018, 0.117, 0.081, 0.127);
    this.arms = [];
    this.legs = [];
    this.time = this.lean = this.bend = this.roll = this.yaw = this.follow = this.shift = 0;
    for (const side of [-1, 1]) {
      oval(this.torso, skin, side * 0.11, 0.84, 0.021, 0.019, 0.036, 0.026);
      const palm = new T.Group();
      root.add(palm);
      oval(palm, skin, 0, 0, 0, 0.049, 0.026, 0.068);
      for (let i = -1.5; i <= 1.5; i++) {
        const finger = oval(palm, skin, i * 0.023, -0.013, 0.078, 0.011, 0.013, 0.049 - Math.abs(i) * 0.006);
        finger.rotation.x = 0.35;
        finger.rotation.y = i * 0.09;
      }
      oval(palm, skin, -side * 0.049, -0.014, 0.016, 0.016, 0.016, 0.045).rotation.y = -side * 0.6;
      this.arms.push({
        side, palm, wrist: new V(side * 0.37, 1.03, -0.1), pole: new V(side, -1, -1),
        shoulder: oval(root, skin, 0, 0, 0, 0.088, 0.092, 0.096),
        elbow: oval(root, skin, 0, 0, 0, 0.058, 0.059, 0.059),
        upper: profile(root, skin, [[0, 0.079], [0.34, 0.083], [0.75, 0.068], [1, 0.055]]),
        lower: profile(root, skin, [[0, 0.057], [0.23, 0.065], [0.58, 0.052], [1, 0.033]]),
        cuff: profile(root, side < 0 ? accent : black, [[0, 0.045], [1, 0.04]]),
      });
      const ankle = new V(side * 0.245, 0.114, -0.48 + side * 0.07);
      const shoe = new T.Group();
      root.add(shoe);
      shoe.position.copy(ankle);
      shoe.rotation.y = side * 0.16;
      oval(shoe, white, 0, -0.065, 0.074, 0.083, 0.052, 0.174);
      oval(shoe, black, 0, -0.074, 0.074, 0.084, 0.036, 0.175);
      oval(shoe, white, 0, -0.012, 0.056, 0.077, 0.075, 0.156);
      oval(shoe, accent, 0, 0, -0.033, 0.077, 0.063, 0.064);
      oval(shoe, white, 0, 0.027, 0, 0.073, 0.067, 0.082);
      const shadow = contact(scene, 0.48, 0.95);
      shadow.position.set(ankle.x, 0.006, ankle.z + 0.055);
      shadow.scale.x = 0.67;
      this.legs.push({
        side, ankle,
        thigh: profile(root, skin, [[0, 0.103], [0.5, 0.11], [1, 0.072]]),
        shorts: profile(root, shorts, [[0, 0], [0, 0.135], [0.3, 0.132], [0.68, 0.128], [1, 0.113], [1, 0]], 1.1, 0.022),
        knee: oval(root, skin, 0, 0, 0, 0.074, 0.079, 0.082),
        calf: profile(root, skin, [[0, 0.048], [0.28, 0.051], [0.65, 0.078], [1, 0.069]]),
        sock: profile(root, white, [[0, 0.055], [0.9, 0.059], [1, 0.061], [1, 0]]),
      });
    }
    this.shade = contact(scene, 1.55, 0.48);
    this.shade.position.z = -0.49;
    root.traverse(o => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
  }

  update(dt, ball, data) {
    this.time += dt;
    const { frame, state, side, tracked } = data;
    const pose = tracked ? frame?.pose_landmarks : null;
    const visible = i => pose?.[i] && (pose[i].visibility ?? 1) > 0.35;
    const shoulders = visible(11) && visible(12);
    const width = shoulders ? Math.max(0.1, Math.abs(pose[12].x - pose[11].x)) : 1;
    const k = 1 - Math.exp(-dt * 15);
    const follow = state === 'IN_FLIGHT';
    const bounce = state === 'DRIBBLING';
    const hold = state === 'ATTACHED';
    const gather = hold && Math.abs(ball.x) < 0.4;
    const dip = bounce ? 0.19 : hold ? clamp((1.18 - ball.y) * 0.59, 0, 0.4) + (gather ? 0.09 : 0) : -0.035;
    this.bend += (dip - this.bend) * k;
    this.follow += (Number(follow) - this.follow) * k;
    const flip = viewSign(frame);
    const torsoOffset = shoulders && visible(23) && visible(24)
      ? flip * (pose[12].x + pose[11].x - pose[23].x - pose[24].x) * 0.19 / width : 0;
    const sway = Math.sin(this.time * 1.48) * 0.018;
    this.shift += (clamp((hold ? ball.x : 0) * 0.12 + torsoOffset, -0.16, 0.16) + sway - this.shift) * k;
    this.roll += ((shoulders ? clamp((pose[12].y - pose[11].y) / width, -0.32, 0.32) : 0) - this.roll) * k;
    this.yaw += ((shoulders ? clamp(((pose[11].z ?? 0) - (pose[12].z ?? 0)) / width, -0.45, 0.45) : 0) - this.yaw) * k;
    const hip = this.torso.position.set(this.shift, 0.953 - this.bend + Math.sin(this.time * 2.6) * 0.006, -0.49 - this.bend * 0.18);
    this.torso.rotation.set(0.095 + this.bend * 0.74, this.yaw, this.roll);
    for (const leg of this.legs) {
      const start = hip.clone().add(new V(leg.side * 0.097, 0.032, 0));
      const { joint } = solveLimb(start, leg.ankle, new V(leg.side * 0.39, 0, 1), 0.46, 0.47);
      leg.knee.position.copy(joint);
      segment(leg.thigh, start, joint);
      segment(leg.shorts, joint.clone().lerp(start, 0.21), start);
      segment(leg.calf, leg.ankle, joint);
      segment(leg.sock, leg.ankle, leg.ankle.clone().lerp(joint, 0.42));
    }
    for (const arm of this.arms) {
      const s = arm.side;
      const dominant = s === side;
      const start = new V(s * 0.211, 0.549, 0).applyQuaternion(this.torso.quaternion).add(hip);
      const index = s < 0 ? 12 : 11;
      const target = new V(s * 0.4, 1.04 - this.bend, -0.12);
      const pole = new V(s * 0.29, -1.2, -0.64);
      if (visible(index) && visible(index + 4)) {
        const project = point => new V(flip * (point.x - pose[index].x) * 0.44 / width,
          (pose[index].y - point.y) * 0.39 / width, clamp(((pose[index].z ?? 0) - (point.z ?? 0)) * 0.22 / width, -0.2, 0.4));
        target.copy(start).add(project(pose[index + 4]));
        target.z += 0.23;
        if (visible(index + 2)) pole.addScaledVector(project(pose[index + 2]), 2);
      }
      const supporting = gather && Math.abs(ball.x) < 0.28;
      const touching = hold && (dominant || supporting);
      const press = !gather && ball.y < 1.27;
      if (touching) {
        target.copy(ball).add(new V(s * (press ? 0.045 : 0.096), press ? 0.12 : -0.052, -0.069));
      } else if (bounce && dominant) {
        target.set(ball.x, Math.max(0.68, Math.min(1.05, ball.y + 0.19)), -0.045);
      } else if (this.follow > 0.01) {
        target.lerp(new V(s * (dominant ? 0.125 : 0.34), dominant ? 2.19 : 1.88, 0.014), this.follow);
      }
      arm.wrist.lerp(target, touching ? 1 : k);
      arm.pole.lerp(pole, k);
      const { joint, end } = solveLimb(start, arm.wrist, arm.pole, 0.36, 0.406);
      arm.shoulder.position.copy(start);
      arm.elbow.position.copy(joint);
      segment(arm.upper, start, joint);
      segment(arm.lower, joint, end);
      segment(arm.cuff, joint.clone().lerp(end, 0.8), joint.clone().lerp(end, 0.94));
      arm.palm.position.copy(end);
      arm.palm.rotation.set(touching ? (press ? 0.23 : -0.65) : 0.55 + this.follow * 0.39, -s * 0.39, touching && !press ? s * -1.48 : 0);
    }
  }
}
