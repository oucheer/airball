import * as T from '../../vendor/three.module.js';
import { canvasMap, random } from './materials.js';

const tau = 2 * Math.PI;

function maple(c, w, h) {
  const rand = random();
  c.fillStyle = '#975e34';
  c.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += 13) {
    for (let x = -rand() * 220; x < w;) {
      const len = 105 + rand() * 195;
      const v = Math.floor(rand() * 26);
      c.fillStyle = `rgb(${209 + v},${161 + v},${100 + v})`;
      c.fillRect(x, y, len - 0.65, 12.45);
      for (let n = 0; n < 13; n++) {
        c.fillStyle = rand() > 0.47 ? '#803c1114' : '#fffad421';
        c.fillRect(x + rand() * len * 0.5, y + rand() * 12, len * rand() * 0.5, 0.65);
      }
      x += len;
    }
  }
}

function markings(c, w, h) {
  const rand = random();
  c.translate(w / 2, h / 2);
  c.scale(w / 20, h / 34);
  const ink = '#222327';
  c.lineWidth = 0.05;
  c.strokeStyle = ink;
  c.strokeRect(-7.5, -14, 15, 28);
  function arc(x, y, r, a = 0, b = tau) {
    c.beginPath();
    c.arc(x, y, r, a, b);
    c.stroke();
  }
  for (let i = 0; i < 2; i++) {
    c.fillStyle = '#a148111c';
    c.fillRect(-2.45, 8.2, 4.9, 5.8);
    c.strokeRect(-2.45, 8.2, 4.9, 5.8);
    arc(0, 8.2, 1.8, Math.PI);
    c.setLineDash([0.39, 0.255]);
    arc(0, 8.2, 1.8, 0, Math.PI);
    c.setLineDash([]);
    arc(0, 12.4, 1.25, Math.PI);
    const angle = Math.acos(6.6 / 6.75);
    arc(0, 12.4, 6.75, Math.PI + angle, tau - angle);
    c.fillStyle = ink;
    for (const s of [-1, 1]) {
      c.fillRect(6.6 * s - 0.025, 10.98, 0.05, 3);
      c.fillRect(1.25 * s - 0.025, 12.4, 0.05, 0.38);
      for (const z of [9, 9.95, 10.9, 12.2]) c.fillRect(s * 2.45, z, s * 0.16, z === 10.9 ? 0.34 : 0.05);
    }
    c.fillStyle = '#22262b';
    c.fillRect(-10, 14.07, 20, 2.93);
    c.fillRect(-10, -14.07, 2.43, 28.14);
    c.fillStyle = '#f6f4ed';
    c.font = 'italic 900 66px Arial Black, Arial';
    c.save();
    c.rotate(Math.PI);
    c.scale(0.012, 0.012);
    c.textAlign = 'center';
    c.fillText('AIRBALL', -355, -1215);
    c.fillText('AIRBALL', 355, -1215);
    c.restore();
    c.rotate(Math.PI);
  }
  c.fillStyle = ink;
  c.fillRect(-7.5, 0, 15, 0.05);
  arc(0, 0, 1.8);
  c.fill();
  c.save();
  c.rotate(Math.PI);
  c.scale(0.01, 0.01);
  c.font = 'italic 900 160px Arial Black, Arial';
  c.fillStyle = '#ff621e';
  c.fillText('AB', -128, 57);
  c.restore();
  for (let i = 0; i < 1300; i++) {
    c.strokeStyle = rand() < 0.5 ? '#47250f28' : '#fffdf941';
    c.lineWidth = 0.006 + rand() * 0.009;
    arc(rand() * 15 - 7.5, rand() * 28 - 14, 0.15 + rand(), i, i + rand() * 0.2);
  }
  // Window mullions and feathered daylight across the varnish.
  c.save();
  c.transform(1, -0.37, 0, 1, 0, 0);
  c.fillStyle = '#fff9dc50';
  c.shadowColor = '#fff4c852';
  c.shadowBlur = 16;
  for (let z = -17; z < 20; z += 3.6) {
    for (let j = 0; j < 3; j++) {
      for (let i = 0; i < 2; i++) c.fillRect(-3.5 + i * 4.85, z + j * 1.13, 4.61, 1.04);
    }
  }
  c.restore();
  const ao = c.createLinearGradient(0, 14.4, 0, 17);
  ao.addColorStop(0, '#00000000');
  ao.addColorStop(1, '#000000cc');
  c.fillStyle = ao;
  c.fillRect(-10, 14.4, 20, 2.6);
}

export function court(reflection) {
  const map = canvasMap(2048, 4096, (c, w, h) => {
    c.save();
    maple(c, w, h);
    c.restore();
    markings(c, w, h);
  });
  const normalMap = canvasMap(512, 512, c => {
    const rand = random();
    for (let y = 0; y < 512; y++) {
      c.fillStyle = `rgb(128,${118 + rand() * 20},255)`;
      c.fillRect(0, y, 512, 1);
    }
  }, false);
  normalMap.wrapS = normalMap.wrapT = T.RepeatWrapping;
  normalMap.repeat.set(4, 8);
  const mat = new T.MeshStandardMaterial({ map, roughness: 0.65, roughnessMap: normalMap, normalMap, normalScale: new T.Vector2(0.12, 0.12) });
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, reflection);
    shader.fragmentShader = `uniform sampler2D mirrorMap;
      uniform vec2 viewport;
      uniform float gloss;\n` + shader.fragmentShader.replace('#include <opaque_fragment>', `
      vec2 coord = gl_FragCoord.xy / viewport;
      coord.x = 1.0 - coord.x;
      float fresnel = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 3.0);
      vec3 reflected = texture2D(mirrorMap, coord + normal.xy * 0.003, 1.9).rgb;
      outgoingLight = mix(outgoingLight, reflected, gloss * (0.09 + 0.25 * fresnel));
      #include <opaque_fragment>`);
  };
  const floor = new T.Mesh(new T.PlaneGeometry(20, 34), mat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.z = -9.5;
  floor.receiveShadow = true;
  return floor;
}
