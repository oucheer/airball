import * as T from '../../vendor/three.module.js';
import { court } from './court.js';

/**
 * Build a small prefiltered arena environment (ceiling panels, warm floor
 * bounce) from a canvas equirect. It is applied only to the athlete and ball,
 * so the court keeps its existing look while skin, eyes and shoes pick up
 * real specular reflections.
 */
export function arenaEnvironment(renderer) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const c = canvas.getContext('2d');
  const sky = c.createLinearGradient(0, 0, 0, 256);
  sky.addColorStop(0.0, '#d7e4ee');
  sky.addColorStop(0.24, '#f1f6fa');
  sky.addColorStop(0.48, '#f7efe1');
  sky.addColorStop(0.52, '#c79a6a');
  sky.addColorStop(0.72, '#9a6a42');
  sky.addColorStop(1.0, '#5c3a22');
  c.fillStyle = sky;
  c.fillRect(0, 0, 512, 256);
  // Soft overhead light panels.
  for (const [x, y, rx, ry, a] of [
    [96, 42, 64, 18, 0.95], [256, 30, 82, 16, 0.9], [416, 46, 60, 18, 0.95],
    [176, 78, 46, 12, 0.5], [338, 86, 42, 12, 0.45], [20, 70, 40, 12, 0.4],
  ]) {
    c.save();
    c.translate(x, y);
    c.scale(rx, ry);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(255,250,238,${a})`);
    g.addColorStop(0.5, `rgba(255,246,230,${a * 0.45})`);
    g.addColorStop(1, 'rgba(255,246,230,0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, 1, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }
  // Cool window band on one side, warm bounce on the other.
  c.fillStyle = 'rgba(206,228,248,0.35)';
  c.fillRect(0, 104, 128, 26);
  c.fillStyle = 'rgba(255,190,130,0.22)';
  c.fillRect(360, 112, 152, 24);
  const tex = new T.CanvasTexture(canvas);
  tex.mapping = T.EquirectangularReflectionMapping;
  tex.colorSpace = T.SRGBColorSpace;
  const pmrem = new T.PMREMGenerator(renderer);
  const target = pmrem.fromEquirectangular(tex);
  tex.dispose();
  pmrem.dispose();
  return target.texture;
}

export function lighting(scene, renderer = null) {
  scene.background = new T.Color(0xe8f1f5);
  scene.add(new T.HemisphereLight(0xf0f6ff, 0xffdac0, 1.64));
  const sun = new T.DirectionalLight(0xffeed6, 2.15);
  sun.position.set(6, 8, -4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -9, right: 9, bottom: -8, top: 8, near: 0.1, far: 27 });
  sun.shadow.normalBias = 0.012;
  sun.shadow.bias = -0.00014;
  scene.add(sun);
  const fill = new T.DirectionalLight(0xc7e4ff, 1.1);
  fill.position.set(-5, 4, 6);
  scene.add(fill);
  const env = renderer ? arenaEnvironment(renderer) : null;
  return { sun, fill, env };
}

export class FloorReflection {
  constructor(scene) {
    this.camera = new T.PerspectiveCamera();
    this.target = new T.WebGLRenderTarget(512, 288, { generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter });
    this.uniforms = {
      mirrorMap: { value: this.target.texture },
      viewport: { value: new T.Vector2() },
      gloss: { value: 1 },
    };
    this.floor = court(this.uniforms);
    scene.add(this.floor);
  }

  resize(renderer, quality) {
    const size = renderer.getDrawingBufferSize(this.uniforms.viewport.value);
    this.uniforms.gloss.value = quality === 'low' ? 0 : 1;
    const scale = Math.min(1, (quality === 'high' ? 768 : 448) / Math.max(size.x, size.y));
    this.target.setSize(Math.max(1, Math.round(size.x * scale)), Math.max(1, Math.round(size.y * scale)));
  }

  render(renderer, scene, camera) {
    if (!this.uniforms.gloss.value) return;
    const mirror = this.camera;
    mirror.projectionMatrix.copy(camera.projectionMatrix);
    mirror.position.copy(camera.position);
    mirror.position.y *= -1;
    mirror.up.set(0, -1, 0);
    mirror.lookAt(camera.aim.x, -camera.aim.y, camera.aim.z);
    this.floor.visible = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.target);
    renderer.render(scene, mirror);
    renderer.setRenderTarget(null);
    renderer.shadowMap.autoUpdate = true;
    this.floor.visible = true;
  }
}
