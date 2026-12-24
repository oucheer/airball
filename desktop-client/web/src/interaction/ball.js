import * as T from '../../vendor/three.module.js';
import { canvasMap, contact, mesh, random } from './materials.js';

function leather(c, w, h) {
  const rand = random();
  c.fillStyle = '#bf4913';
  c.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += 6) {
    for (let x = 0; x < w; x += 6) {
      c.fillStyle = rand() > 0.25 ? '#ec7526' : '#d55a15';
      c.beginPath();
      c.arc(x + (y % 12 ? 3 : 0), y, rand() * 0.65 + 2, 0, 2 * Math.PI);
      c.fill();
    }
  }
  c.fillStyle = '#281914';
  c.font = 'italic 900 42px Arial Black, Arial';
  c.fillText('AIRBALL', 676, 210);
  c.beginPath();
  c.moveTo(0, 256);
  c.lineTo(w, 256);
  for (let i = 0; i <= 4; i++) {
    c.moveTo(i * 256, 0);
    c.lineTo(i * 256, h);
  }
  for (const x of [256, 768]) {
    for (const s of [-1, 1]) {
      c.moveTo(x, 0);
      c.bezierCurveTo(x + s * 207, 114, x + s * 207, 398, x, h);
    }
  }
  c.strokeStyle = '#ff993d';
  c.lineWidth = 13;
  c.stroke();
  c.lineWidth = 9;
  c.strokeStyle = '#211a17';
  c.stroke();
}

export class GameBall {
  constructor(scene, radius) {
    const map = canvasMap(1024, 512, leather);
    this.leather = new T.MeshStandardMaterial({ map, bumpMap: map, bumpScale: 0.002, roughness: 0.68 });
    this.object = new T.Group();
    scene.add(this.object);
    this.skin = mesh(this.object, new T.SphereGeometry(radius, 48, 32), this.leather);
    this.skin.castShadow = true;
    this.shadow = contact(scene, 1);
    this.squash = 0;
    this.reset = 0;
    this.position = this.object.position;
  }

  update(dt, target, data, flip) {
    if (this.state && data.state === 'ATTACHED' && this.state !== data.state) {
      this.reset = this.state === 'DRIBBLING' ? 0.09 : 0.32;
      this.duration = this.reset;
      this.start = this.position.clone();
    }
    this.state = data.state;
    this.position.copy(target);
    if (this.reset > 0 && data.state === 'ATTACHED') {
      this.reset = Math.max(0, this.reset - dt);
      const u = this.reset / this.duration;
      this.position.lerp(this.start, u * u * (3 - 2 * u));
    } else this.reset = 0;
    const q = data.quaternion;
    this.skin.quaternion.set(q.x, q.y * flip, q.z * flip, q.w);
    this.skin.rotateZ(0.38);
    this.squash *= Math.exp(-dt * 24);
    this.object.scale.set(1 + this.squash / 2, 1 - this.squash, 1 + this.squash / 2);
    const { x, y, z } = this.position;
    this.shadow.position.set(x, 0.008, z);
    this.shadow.scale.setScalar(0.36 + y * 0.42);
    this.shadow.material.opacity = 0.94 / (1 + 2.3 * y);
  }
}
