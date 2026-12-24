import * as T from '../../vendor/three.module.js';
import { court } from './court.js';

export function lighting(scene) {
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
  return sun;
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
