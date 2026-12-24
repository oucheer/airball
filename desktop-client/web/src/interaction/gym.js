import * as T from '../../vendor/three.module.js';
import { formatDuration } from '../core/clock.js';
import { Batch, canvasMap, contact, material, random, sign } from './materials.js';

function scoreboard(scene, b, steel) {
  b.add(steel, -5.32, 3.54, 7.21, 3.56, 1.7, 0.26);
  const board = sign(scene, -5.32, 3.54, 7.07, 3.44, 1.58, () => {});
  const map = board.material.map;
  const c = map.image.getContext('2d');
  let key;
  return stats => {
    const time = formatDuration(stats.duration_sec);
    const next = `${time}:${stats.makes}:${stats.shots}:${stats.dribbles}`;
    if (key === next) return;
    key = next;
    c.fillStyle = '#090c0f';
    c.fillRect(0, 0, 1024, 470);
    c.textAlign = 'center';
    c.fillStyle = '#a0a3a5';
    c.font = 'bold 36px Arial';
    c.fillText('TRAINING   TIME', 512, 62);
    c.font = 'bold 160px Consolas, monospace';
    c.shadowBlur = 22;
    c.shadowColor = c.fillStyle = '#ff5e24';
    c.fillText(time, 512, 208);
    for (const [i, label] of ['MADE', 'ATTEMPTS', 'DRIBBLES'].entries()) {
      const x = 185 + 327 * i;
      c.shadowBlur = 0;
      c.font = 'bold 38px Arial';
      c.fillStyle = '#d8dfe3';
      c.fillText(label, x, 290);
      c.font = 'bold 124px Consolas, monospace';
      c.shadowBlur = 12;
      c.shadowColor = c.fillStyle = i === 0 ? '#f9bc42' : '#fff6d4';
      c.fillText(String([stats.makes, stats.shots, stats.dribbles][i]).padStart(2, '0'), x, 420, 300);
    }
    c.shadowBlur = 0;
    c.fillStyle = '#00000050';
    for (let y = 0; y < 470; y += 7) c.fillRect(0, y, 1024, 2);
    map.needsUpdate = true;
  };
}

export function gym(scene, leather) {
  const b = new Batch();
  const steel = material(0x272b2e, 0.42, 0.35);
  const pad = material(0x323537);
  const orange = material(0xff5715);
  const silver = material(0xa3abac, 0.42, 0.38);
  const white = material(0xf3eee8);
  const concrete = material(0xb8b8b4);
  const rand = random();
  concrete.map = canvasMap(512, 512, c => {
    c.fillStyle = '#eeeeec';
    c.fillRect(0, 0, 512, 512);
    c.fillStyle = '#16141216';
    for (let i = 0; i < 16000; i++) c.fillRect(rand() * 512, rand() * 512, rand() * 4, rand() * 4);
    for (const x of [42, 470]) for (const y of [42, 470]) c.fillRect(x, y, 5, 5);
    const g = c.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0, '#00000029');
    g.addColorStop(1, '#00000000');
    c.fillStyle = g;
    c.fillRect(0, 0, 512, 512);
  });
  const light = new T.MeshBasicMaterial({ color: 0xfffaf0, toneMapped: false });
  const glass = new T.MeshBasicMaterial({ map: canvasMap(128, 256, c => {
    const g = c.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, '#b1d7eb');
    g.addColorStop(0.7, '#fffffa');
    g.addColorStop(1, '#e5f0ee');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 256);
  }), toneMapped: false });
  for (const z of [7.5, -26.5]) {
    const front = z > 0 ? -1 : 1;
    b.add(steel, 0, 4.5, z, 20, 9, 0.1);
    for (let x = -9.5; x < 10; x++) {
      b.add(pad, x, 1.14, z + front * 0.14, 0.976, 2.22, 0.2);
      for (const y of [3.45, 5.6, 7.75]) b.add(concrete, x, y, z + front * 0.08, 0.994, 2.14, 0.12);
    }
    b.add(orange, 0, 2.32, z + front * 0.15, 20, 0.058, 0.08);
    b.add(steel, 0, 0.08, z + front * 0.25, 20, 0.16, 0.05);
    for (const x of [-8.75, -2.78, 2.78, 8.75]) b.add(steel, x, 4.5, z + front * 0.2, 0.17, 9, 0.29);
  }
  b.add(pad, 0, 5.5, 7.32, 5.42, 6.45, 0.2);
  for (let i = -24; i <= 24; i++) b.add(steel, i * 0.11, 5.55, 7.19, 0.045, 6.28, 0.08);
  sign(scene, 0, 5.27, 7.09, 4.76, 1.63, (c, w) => {
    c.textAlign = 'center';
    c.fillStyle = '#f9f8f4';
    c.font = 'italic 900 194px Arial Black, Arial';
    c.fillText('AIRBALL', w / 2, 205, 960);
    c.font = 'bold 58px Arial';
    c.fillText('PERFORMANCE  CENTER', w / 2, 292);
    c.fillStyle = '#ff5918';
    c.fillRect(410, 329, 204, 10);
  });
  sign(scene, 5.55, 3.96, 7.29, 4.8, 2.05, (c, w) => {
    c.textAlign = 'center';
    c.font = 'italic 900 150px Arial Black, Arial';
    c.fillStyle = '#222629';
    c.fillText('EARN YOUR', w / 2, 183, 980);
    c.fillText('NEXT SHOT', w / 2, 340, 940);
    c.fillStyle = '#f44c0d';
    c.fillRect(106, 385, 812, 15);
  });
  const updateBoard = scoreboard(scene, b, steel);
  const duct = new T.CylinderGeometry(0.5, 0.5, 1, 24).rotateX(Math.PI / 2);
  b.add(pad, 0, 8.91, -9.5, 20.1, 0.2, 34);
  for (const s of [-1, 1]) {
    const x = s * 10;
    b.add(pad, x, 4.5, -9.5, 0.12, 9, 34);
    b.add(orange, x * 0.99, 2.34, -9.5, 0.09, 0.075, 34);
    b.add(steel, x * 0.98, 2.69, -9.5, 0.38, 0.16, 34);
    b.add(silver, s * 7.2, 7.07, -9.5, 0.76, 0.76, 34, 0, duct);
    for (let z = 6.5; z > -26; z -= 1.8) {
      b.add(silver, s * 7.2, 7.07, z, 0.81, 0.81, 0.07, 0, duct);
      b.add(glass, x * 0.99, 5.1, z, 0.1, 4.58, 1.73);
      b.add(steel, x * 0.98, 5.19, z, 0.1, 0.09, 1.8);
      b.add(steel, x * 0.98, 5.19, z, 0.1, 4.8, 0.06);
      b.add(steel, x * 0.98, 4.5, z + 0.9, 0.38, 9, 0.15);
    }
  }
  for (let z = 6.7; z > -26; z -= 4.2) {
    for (const y of [7.46, 8.5]) b.add(steel, 0, y, z, 20, 0.18, 0.22);
    for (let i = 0; i < 20; i++) b.add(steel, i - 9.5, 7.98, z, 0.095, 1.46, 0.12, i % 2 ? 0.78 : -0.78);
    for (const x of [-6, -2, 2, 6]) {
      b.add(steel, x, 7.03, z, 0.04, 0.82, 0.04);
      b.add(silver, x, 6.68, z, 2.55, 0.16, 0.56);
      b.add(light, x, 6.59, z, 2.44, 0.035, 0.47);
    }
  }
  b.build(scene);

  const props = new Batch();
  const pipe = new T.CylinderGeometry(0.5, 0.5, 1, 24);
  const ball = new T.SphereGeometry(0.12, 24, 16);
  const cone = new T.CylinderGeometry(0.026, 0.124, 0.36, 20);
  const wood = material(0xb68251);
  const water = material(0x6c9cb4);
  for (const side of [-1, 1]) {
    const x = 5.8 * side;
    const shade = contact(scene, 5, 0.82);
    shade.scale.y = 0.32;
    shade.position.set(x, 0.01, 6.24);
    for (const dz of [-0.18, 0, 0.18]) props.add(wood, x, 0.49, 6.34 + dz, 3.44, 0.07, 0.16);
    for (const dx of [-1.36, 1.36]) {
      props.add(silver, x + dx, 0.23, 6.34, 0.11, 0.46, 0.43);
      props.add(wood, x, 0.75 + 0.08 * dx, 6.58, 3.44, 0.18, 0.06);
    }
    props.add(white, x + 0.6, 0.54, 6.33, 0.38, 0.03, 0.54);
    props.add(white, x + 0.6, 0.39, 6.05, 0.38, 0.32, 0.03);
    props.add(white, x - 0.97, 0.7, 6.29, 0.118, 0.35, 0.118, 0, pipe);
    props.add(orange, x - 0.97, 0.895, 6.29, 0.09, 0.04, 0.09, 0, pipe);
    const rack = side * 3;
    for (const dx of [-0.72, 0.72]) {
      props.add(silver, rack + dx, 0.57, 5.66, 0.05, 1.02, 0.34);
      props.add(steel, rack + dx, 0.07, 5.66, 0.14, 0.14, 0.14);
    }
    for (const y of [0.22, 0.57, 0.92]) {
      for (const dz of [-0.1, 0.1]) props.add(silver, rack, y, 5.66 + dz, 1.45, 0.04, 0.033);
      for (let i = -2; i <= 2; i++) props.add(leather, rack + i * 0.26, y + 0.09, 5.66, 1, 1, 1, i * 1.7 + y, ball);
    }
    props.add(white, side * 8.3, 0.53, 6.1, 0.58, 1.06, 0.55);
    props.add(water, side * 8.3, 1.32, 6.1, 0.41, 0.52, 0.41, 0, pipe);
    props.add(steel, side * 8.3, 0.78, 5.82, 0.42, 0.31, 0.03);
    for (let i = 0; i < 4; i++) {
      const cx = side * (3.75 + i * 0.84);
      const z = 3.9 - i * 0.6;
      props.add(orange, cx, 0.19, z, 1, 1, 1, 0, cone);
      props.add(orange, cx, 0.02, z, 0.3, 0.04, 0.3);
      props.add(white, cx, 0.24, z, 0.135, 0.05, 0.135, 0, pipe);
    }
  }
  props.build(scene, true);
  return updateBoard;
}
