import * as T from '../../vendor/three.module.js';
import { Batch, material, mesh, sign, contact } from './materials.js';

export class NetMotion {
  constructor() {
    this.swish = this.rim = this.board = 10;
    this.direction = 0;
    this.force = 0;
  }

  hit(kind, speed, offset) {
    if (kind === 'score') this.swish = 0;
    else if (kind === 'rim') this.rim = 0;
    else if (kind === 'backboard' || kind === 'pole') this.board = 0;
    else return;
    this.direction = T.MathUtils.clamp(offset / 0.27, -1, 1);
    this.force = Math.min(1, speed / 4);
  }

  step(dt) {
    this.swish += dt;
    this.rim += dt;
    this.board += dt;
    const pulse = (t, freq, decay) => Math.sin(t * freq) * Math.exp(-decay * t);
    this.stretch = pulse(this.swish, 17, 6) * 0.26;
    this.sway = this.direction * (pulse(this.rim, 16, 5) * this.force * 0.12 + this.stretch);
    this.pitch = pulse(this.rim, 81, 12) * this.force * 0.084;
    this.shake = pulse(this.board, 67, 13) * this.force * 0.04;
  }
}

function net(parent, radius) {
  const points = [];
  const indices = [];
  // Two counter-wound families of cords, each a triangular tube.
  for (let strand = 0; strand < 24; strand++) {
    for (let j = 0; j <= 12; j++) {
      const a = (Math.floor(strand / 2) + (strand % 2 ? -j : j) * 0.25) * Math.PI / 6;
      const y = j / 12;
      const r = radius * (1 - 0.4 * Math.sin(y * 2.05));
      for (let k = 0; k < 3; k++) {
        const b = k * 2 * Math.PI / 3;
        const n = points.length;
        points.push({ x: Math.cos(a) * r + Math.cos(b) * 0.005, y, z: Math.sin(a) * r + Math.sin(b) * 0.005 });
        const next = n + (k === 2 ? -2 : 1);
        if (j < 12) indices.push(n, next, n + 3, next, next + 3, n + 3);
      }
    }
  }
  const geo = new T.BufferGeometry();
  const pos = new T.BufferAttribute(new Float32Array(points.length * 3), 3).setUsage(T.DynamicDrawUsage);
  geo.setAttribute('position', pos);
  geo.setIndex(indices);
  const cords = mesh(parent, geo, new T.MeshBasicMaterial({ color: 0xfffcf3, side: T.DoubleSide }));
  cords.frustumCulled = false;
  return motion => {
    const { stretch, direction, sway } = motion;
    points.forEach(({ x, y, z }, i) => {
      const curl = 1 + stretch * y * y * 1.65;
      pos.setXYZ(i, x * curl + sway * y, -y * (0.48 + stretch * (1 + direction * x * 2)), z * curl + stretch * y * y * 0.45);
    });
    pos.needsUpdate = true;
  };
}

export function hoop(scene, cfg) {
  const [x, y, z] = cfg.rim_center;
  const { backboard_width: w, backboard_height: h, backboard_bottom_y: bottom, backboard_z: bz } = cfg;
  const root = new T.Group();
  scene.add(root);
  const frame = new Batch();
  const pad = material(0x181b20);
  const steel = material(0xa7adb0, 0.34, 0.45);
  const white = material(0xffffff);
  const orange = material(0xff4c08, 0.32, 0.13);
  const shade = contact(scene, 2.3);
  shade.position.set(x, 0.01, bz + 0.5);
  frame.add(steel, x, 1.58, bz + 0.14, 0.13, 3.16, 0.13);
  frame.add(pad, x, 1.01, bz + 0.2, 0.38, 2.02, 0.4);
  frame.add(pad, x, 0.22, bz + 0.75, 0.79, 0.44, 1.31);
  frame.add(orange, x, 0.29, bz - 0.008, 0.38, 0.042, 0.016);
  sign(root, x, 1.23, bz - 0.004, 0.26, 0.22, c => {
    c.fillStyle = '#f8f6ee';
    c.font = 'italic 900 620px Arial';
    c.fillText('AB', 20, 620);
  });
  for (const s of [-1, 1]) {
    frame.add(steel, x + s * 0.26, 2.65, bz + 0.09, 0.064, 1.06, 0.06, -s * 0.52);
    frame.add(pad, x + s * w / 2, bottom + h / 2, bz, 0.044, h, 0.084);
    frame.add(white, x + s * (w / 2 - 0.045), bottom + h / 2, bz - 0.035, 0.028, h - 0.08, 0.012);
    frame.add(white, x + s * 0.3, y + 0.23, bz - 0.036, 0.036, 0.46, 0.013);
    frame.add(white, x, y + (1 + s) * 0.22, bz - 0.035, 0.6, 0.036, 0.014);
    frame.add(white, x, bottom + h / 2 + s * (h / 2 - 0.05), bz - 0.036, w - 0.07, 0.028, 0.012);
  }
  frame.add(pad, x, bottom + h, bz, w + 0.04, 0.05, 0.092);
  frame.add(pad, x, bottom, bz, w + 0.04, 0.13, 0.126);
  frame.add(orange, x, y - 0.032, (z + cfg.rim_radius + bz) / 2, 0.18, 0.069, bz - z - cfg.rim_radius);
  frame.build(root, true);
  mesh(root, new T.BoxGeometry(w, h, 0.06),
    new T.MeshPhongMaterial({ color: 0xb9e3ee, transparent: true, opacity: 0.22, depthWrite: false, shininess: 88 }), x, bottom + h / 2, bz);
  const rim = new T.Group();
  rim.position.set(x, y, z);
  root.add(rim);
  const ring = mesh(rim, new T.TorusGeometry(cfg.rim_radius, cfg.rim_tube_radius, 12, 64), orange);
  ring.rotation.x = Math.PI / 2;
  ring.castShadow = true;
  const update = net(rim, cfg.rim_radius);
  const motion = new NetMotion();
  motion.step(0);
  update(motion);
  return {
    motion,
    update(dt) {
      if (Math.min(motion.swish, motion.rim, motion.board) > 1.6) return;
      motion.step(dt);
      root.rotation.x = motion.shake * 0.2;
      rim.rotation.x = motion.pitch;
      update(motion);
    },
  };
}
