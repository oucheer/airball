import * as T from '../../vendor/three.module.js';

export function canvasMap(w, h, draw, color = true) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d'), w, h);
  const map = new T.CanvasTexture(canvas);
  if (color) map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

export function random(seed = 23) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}

export function material(color, roughness = 0.65, metalness = 0) {
  return new T.MeshStandardMaterial({ color, roughness, metalness });
}

export function mesh(parent, geo, mat, x = 0, y = 0, z = 0) {
  const m = new T.Mesh(geo, mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

export function sign(parent, x, y, z, w, h, draw, rotation = Math.PI) {
  const map = canvasMap(1024, Math.round(1024 * h / w), draw);
  const m = mesh(parent, new T.PlaneGeometry(w, h),
    new T.MeshBasicMaterial({ map, transparent: true, toneMapped: false }), x, y, z);
  m.rotation.y = rotation;
  return m;
}

export function contact(parent, size, opacity = 0.6) {
  const map = canvasMap(128, 128, c => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, '#180d05');
    g.addColorStop(0.4, '#180d0577');
    g.addColorStop(1, '#180d0500');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });
  const m = mesh(parent, new T.PlaneGeometry(size, size),
    new T.MeshBasicMaterial({ map, opacity, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.005;
  return m;
}

// Repeated static parts share one draw call per geometry/material pair.
export class Batch {
  constructor() {
    this.cube = new T.BoxGeometry();
    this.parts = new Map();
    this.transform = new T.Object3D();
  }

  add(mat, x, y, z, w, h, d, angle = 0, geometry = this.cube) {
    if (!this.parts.has(mat)) this.parts.set(mat, new Map());
    const shapes = this.parts.get(mat);
    if (!shapes.has(geometry)) shapes.set(geometry, []);
    const o = this.transform;
    o.position.set(x, y, z);
    o.scale.set(w, h, d);
    o.rotation.set(0, 0, angle);
    o.updateMatrix();
    shapes.get(geometry).push(o.matrix.clone());
  }

  build(parent, shadows = false) {
    for (const [mat, shapes] of this.parts) {
      for (const [geometry, matrices] of shapes) {
        const m = new T.InstancedMesh(geometry, mat, matrices.length);
        matrices.forEach((matrix, i) => m.setMatrixAt(i, matrix));
        m.receiveShadow = shadows;
        m.castShadow = shadows;
        parent.add(m);
      }
    }
  }
}
