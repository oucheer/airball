import * as T from '../../vendor/three.module.js';
import { GameBall } from './ball.js';
import { TrainingCamera } from './camera.js';
import { gym } from './gym.js';
import { hoop } from './hoop.js';
import { lighting, FloorReflection } from './lighting.js';
import { mesh } from './materials.js';
import { Player, toView, viewSign } from './player.js';
import { disposeHumanTextures } from './humanTextures.js';

const caps = { high: 1440, medium: 1080, low: 720 };

export class InteractionStage {
  constructor(canvas, { config, client }) {
    this.canvas = canvas;
    try {
      this.renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    } catch (err) {
      this.error = err;
      return;
    }
    const renderer = this.renderer;
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.03;
    renderer.shadowMap.type = T.PCFShadowMap;
    this.scene = new T.Scene();
    this.camera = new TrainingCamera();
    const lit = lighting(this.scene, this.renderer);
    this.sun = lit.sun;
    this.env = lit.env;
    this.reflection = new FloorReflection(this.scene);
    this.ball = new GameBall(this.scene, config.ball.radius);
    if (this.env) {
      this.ball.leather.envMap = this.env;
      this.ball.leather.envMapIntensity = 0.55;
      this.ball.leather.needsUpdate = true;
    }
    this.updateBoard = gym(this.scene, this.ball.leather);
    this.hoop = hoop(this.scene, config.hoop);
    this.player = new Player(this.scene, this.env);
    this.anchor = mesh(this.scene, new T.SphereGeometry(0.035), new T.MeshBasicMaterial({ color: 0x54ffd3, depthTest: false }));
    this.anchor.renderOrder = 10;
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(180), 3));
    this.line = new T.Line(geometry, new T.LineBasicMaterial({ color: 0xff9b39 }));
    this.line.frustumCulled = false;
    this.scene.add(this.line);
    this.flip = -1;
    this.side = -1;
    this.time = this.lost = this.samples = this.sampleTime = 0;
    this.setConfig(config, client);
    this._ready = true;
  }

  setConfig(config, client) {
    if (this.error) return;
    this.config = config;
    this.client = client;
    this.scale = 1;
    this.renderer.shadowMap.enabled = client.quality !== 'low';
    this.sun.castShadow = this.renderer.shadowMap.enabled;
    this.resize();
  }

  resize() {
    if (this.error) return;
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    const cap = caps[this.client.quality] ?? caps.high;
    const ratio = Math.min(window.devicePixelRatio || 1, cap / h, cap * 16 / 9 / w) * this.scale;
    this.renderer.setSize(Math.max(1, Math.round(w * ratio)), Math.max(1, Math.round(h * ratio)), false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.reflection.resize(this.renderer, this.client.quality);
  }

  impact({ kind, speed, position }) {
    if (this.error) return;
    if (kind === 'floor') this.ball.squash = Math.min(0.105, speed / 55);
    else this.hoop.motion.hit(kind, speed, this.flip * position.x);
  }

  update(dt, data) {
    if (this.error || data.paused) return;
    this.time += dt;
    this.flip = viewSign(data.frame);
    const side = data.dominant === 'Left' ? 1 : -1;
    this.side = T.MathUtils.damp(this.side, side, 6, dt);
    this.lost = data.tracked ? 0 : this.lost + dt;
    if (data.tracked) this.lastPose = data.frame;
    if (this.lost > 0.38) this.lastPose = null;
    const target = toView(data.position, this.flip);
    if (!data.active && data.anchorVisible) target.copy(toView(data.anchor, this.flip));
    const hold = !data.tracked && this.lastPose && (!data.active || data.state === 'ATTACHED');
    const idle = (!data.active && !data.anchorVisible) || (data.state === 'ATTACHED' && this.lost > 0.38);
    if (hold) target.copy(this.ball.position);
    else if (idle) {
      target.set(side * 0.486, 1.09 + Math.sin(this.time * 2.6) * 0.01, -0.06);
      if (this.time > dt) target.lerp(this.ball.position, Math.exp(-dt * 9));
    }
    this.ball.update(dt, target, data, this.flip);
    this.player.update(dt, this.ball.position, { state: data.state, frame: this.lastPose, tracked: !!this.lastPose, side });
    this.hoop.update(dt);
    this.camera.update(dt, this.ball.position, data.state, this.client.fixedCamera, this.side);
    this.updateBoard(data.stats);
    this.anchor.visible = data.anchorVisible && this.client.showAnchor;
    if (this.anchor.visible) this.anchor.position.copy(toView(data.anchor, this.flip));
    this.line.visible = this.client.showTrajectory && data.trail.length > 1;
    if (this.line.visible) {
      const attr = this.line.geometry.attributes.position;
      data.trail.forEach((p, i) => attr.setXYZ(i, p.x * this.flip, p.y, p.z));
      attr.needsUpdate = true;
      this.line.geometry.setDrawRange(0, data.trail.length);
    }
  }

  render(dt = 0) {
    if (this.error) return;
    this.reflection.render(this.renderer, this.scene, this.camera);
    this.renderer.render(this.scene, this.camera);
    if (dt <= 0 || !this.client.adaptive || this.camera.entering) return;
    this.samples++;
    this.sampleTime += dt;
    if (this.sampleTime < 2) return;
    const fps = this.samples / this.sampleTime;
    const next = T.MathUtils.clamp(this.scale + (fps < 52 ? -0.12 : fps > 65 ? 0.04 : 0), 0.58, 1);
    this.samples = this.sampleTime = 0;
    if (this.scale !== next) {
      this.scale = next;
      this.resize();
    }
  }

  dispose() {
    if (!this.renderer) return;
    const resources = new Set();
    this.scene.traverse(o => {
      if (o.isInstancedMesh) resources.add(o);
      if (o.geometry) resources.add(o.geometry);
      if (o.material) {
        resources.add(o.material);
        for (const item of Object.values(o.material)) if (item?.isTexture) resources.add(item);
      }
    });
    resources.forEach(item => item.dispose());
    this.sun.shadow.dispose();
    this.env?.dispose();
    this.reflection.target.dispose();
    disposeHumanTextures();
    this.renderer.dispose();
  }
}
