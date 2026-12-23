/**
 * 3D Interaction Stage：独立的极简 3D 视口（相当于 RenderTexture 视口），
 * 只包含篮球、篮筐/篮板/支柱、极简地面参考线、手部虚拟锚点与轨迹线。
 * 不创建完整球场/观众席/3D 人物等环境资产。
 */
import * as THREE from '../../vendor/three.module.js';

const COLOR_BG = 0x0b1322;
const COLOR_FLOOR = 0x111c2e;
const COLOR_GRID = 0x22324a;
const COLOR_RIM = 0xff7a1f;
const COLOR_NET = 0xd7e0ec;
const COLOR_ANCHOR = 0x38d6c4;
const COLOR_TRAIL = 0xffb066;
const COLOR_SCORE = 0x4ade80;

function createBasketballTexture() {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  // 底色渐变（橙褐色篮球）
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#e07a2e');
  grad.addColorStop(0.5, '#d96a22');
  grad.addColorStop(1, '#c95d1c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  // 颗粒纹理（确定性伪随机，避免每次闪烁）
  let seed = 1234567;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (let i = 0; i < 5200; i += 1) {
    const x = rand() * w;
    const y = rand() * h;
    const r = 1 + rand() * 1.6;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(90,35,5,0.22)' : 'rgba(255,170,95,0.16)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // 沟槽
  ctx.strokeStyle = '#1b120a';
  ctx.lineWidth = 13;
  ctx.lineCap = 'round';
  const line = (x1, y1, x2, y2) => {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };
  line(0, h / 2, w, h / 2); // 赤道
  line(0, 0, 0, h); // 经线（接缝在 u=0/1）
  line(w / 2, 0, w / 2, h); // 另一条经线
  // 两条弧形沟槽
  for (const cx of [w * 0.25, w * 0.75]) {
    ctx.beginPath();
    if (cx < w / 2) {
      ctx.moveTo(cx, 0);
      ctx.bezierCurveTo(cx - w * 0.22, h * 0.3, cx - w * 0.22, h * 0.7, cx, h);
    } else {
      ctx.moveTo(cx, 0);
      ctx.bezierCurveTo(cx + w * 0.22, h * 0.3, cx + w * 0.22, h * 0.7, cx, h);
    }
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

export class InteractionStage {
  constructor(canvas, { config, showTrajectory = true, showAnchor = true } = {}) {
    this.canvas = canvas;
    this.config = config;
    this.showTrajectory = showTrajectory;
    this.showAnchor = showAnchor;
    this._flash = 0;
    this._flashType = null;
    this._ready = false;
    try {
      this._init();
      this._ready = true;
    } catch (err) {
      console.error('[stage] WebGL init failed', err);
      this.error = err;
    }
  }

  _init() {
    const renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(COLOR_BG);
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.1, 60);
    camera.position.set(0, 2.55, -3.45);
    camera.lookAt(0, 1.95, 2.2);
    this.camera = camera;

    // 灯光
    scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x1a2434, 1.25));
    const key = new THREE.DirectionalLight(0xffffff, 2.3);
    key.position.set(3.5, 6.5, -1.5);
    scene.add(key);
    const warm = new THREE.DirectionalLight(0xffb066, 0.55);
    warm.position.set(-3.5, 3.0, 5.0);
    scene.add(warm);

    this._buildFloor();
    this._buildHoop();
    this._buildBall();
    this._buildHelpers();
  }

  _buildFloor() {
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 16),
      new THREE.MeshStandardMaterial({ color: COLOR_FLOOR, roughness: 0.95, metalness: 0.0 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, 1.5);
    this.scene.add(floor);
    const grid = new THREE.GridHelper(16, 32, COLOR_GRID, 0x18263b);
    grid.position.set(0, 0.004, 1.5);
    grid.material.transparent = true;
    grid.material.opacity = 0.55;
    this.scene.add(grid);

    // 出手基准线（手部控制平面 z=0）
    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-2.4, 0.012, 0),
      new THREE.Vector3(2.4, 0.012, 0),
    ]);
    const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: COLOR_RIM, transparent: true, opacity: 0.55 }));
    this.scene.add(line);
  }

  _buildHoop() {
    const hoop = this.config.hoop;
    const [cx, cy, cz] = hoop.rim_center;
    const group = new THREE.Group();

    // 篮筐
    const rimMat = new THREE.MeshStandardMaterial({
      color: COLOR_RIM,
      metalness: 0.55,
      roughness: 0.32,
      emissive: new THREE.Color(0x000000),
    });
    this.rimMaterial = rimMat;
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(Number(hoop.rim_radius), Math.max(0.026, Number(hoop.rim_tube_radius) * 1.5), 14, 48),
      rimMat,
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.set(cx, cy, cz);
    group.add(rim);

    // 篮网（简化线框）
    this.netMaterial = new THREE.LineBasicMaterial({ color: COLOR_NET, transparent: true, opacity: 0.7 });
    const netPoints = [];
    const strands = 12;
    const topR = Number(hoop.rim_radius) * 0.94;
    const bottomR = topR * 0.55;
    const depth = 0.36;
    for (let i = 0; i < strands; i += 1) {
      const a0 = (i / strands) * Math.PI * 2;
      const a1 = ((i + 0.5) / strands) * Math.PI * 2;
      const a2 = ((i + 1) / strands) * Math.PI * 2;
      const p0 = new THREE.Vector3(cx + Math.cos(a0) * topR, cy - 0.01, cz + Math.sin(a0) * topR);
      const p1 = new THREE.Vector3(cx + Math.cos(a1) * bottomR, cy - depth * 0.55, cz + Math.sin(a1) * bottomR);
      const p2 = new THREE.Vector3(cx + Math.cos(a2) * topR, cy - 0.01, cz + Math.sin(a2) * topR);
      const p3 = new THREE.Vector3(cx + Math.cos(a1) * bottomR * 0.92, cy - depth, cz + Math.sin(a1) * bottomR * 0.92);
      netPoints.push(p0, p1, p1, p2, p1, p3);
    }
    const netGeo = new THREE.BufferGeometry().setFromPoints(netPoints);
    const net = new THREE.LineSegments(netGeo, this.netMaterial);
    group.add(net);

    // 篮板
    const bbZ = Number(hoop.backboard_z);
    const bbW = Number(hoop.backboard_width);
    const bbH = Number(hoop.backboard_height);
    const bbBottom = Number(hoop.backboard_bottom_y);
    const bbMat = new THREE.MeshStandardMaterial({
      color: 0xdce8fb,
      transparent: true,
      opacity: 0.16,
      roughness: 0.15,
      metalness: 0.2,
      side: THREE.DoubleSide,
    });
    const backboard = new THREE.Mesh(new THREE.BoxGeometry(bbW, bbH, 0.04), bbMat);
    backboard.position.set(cx, bbBottom + bbH / 2, bbZ);
    group.add(backboard);

    const edgeMat = new THREE.LineBasicMaterial({ color: 0xa9c2e8, transparent: true, opacity: 0.85 });
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(backboard.geometry), edgeMat);
    edges.position.copy(backboard.position);
    group.add(edges);

    // 篮板内框（瞄准框）
    const sqW = 0.62;
    const sqH = 0.46;
    const sqBottom = cy + 0.06;
    const sqZ = bbZ - 0.026;
    const sqPts = [
      new THREE.Vector3(cx - sqW / 2, sqBottom, sqZ),
      new THREE.Vector3(cx + sqW / 2, sqBottom, sqZ),
      new THREE.Vector3(cx + sqW / 2, sqBottom + sqH, sqZ),
      new THREE.Vector3(cx - sqW / 2, sqBottom + sqH, sqZ),
      new THREE.Vector3(cx - sqW / 2, sqBottom, sqZ),
    ];
    const square = new THREE.Line(new THREE.BufferGeometry().setFromPoints(sqPts), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 }));
    group.add(square);

    // 支柱与支臂
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x2c3b55, metalness: 0.4, roughness: 0.5 });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 2.75, 14), poleMat);
    pole.position.set(cx, 1.375, bbZ + 0.16);
    group.add(pole);
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.5), poleMat);
    base.position.set(cx, 0.03, bbZ + 0.16);
    group.add(base);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.2), poleMat);
    arm.position.set(cx, cy + 0.12, bbZ + 0.07);
    group.add(arm);

    this.scene.add(group);
    this.hoopGroup = group;
  }

  _buildBall() {
    const ballCfg = this.config.ball;
    const radius = Number(ballCfg.radius ?? 0.12);
    const texture = createBasketballTexture();
    texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.ballMaterial = new THREE.MeshStandardMaterial({
      map: texture,
      roughness: 0.62,
      metalness: 0.02,
    });
    const ball = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 32), this.ballMaterial);
    ball.position.set(0, 1.15, 0);
    this.scene.add(ball);
    this.ballMesh = ball;

    // 简化接触阴影（纯视觉，不参与物理）
    this.shadowMesh = new THREE.Mesh(
      new THREE.CircleGeometry(radius * 1.7, 28),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }),
    );
    this.shadowMesh.rotation.x = -Math.PI / 2;
    this.shadowMesh.position.set(0, 0.008, 0);
    this.scene.add(this.shadowMesh);
  }

  _buildHelpers() {
    // 手部虚拟锚点标记
    const anchorMat = new THREE.MeshBasicMaterial({ color: COLOR_ANCHOR, transparent: true, opacity: 0.9 });
    this.anchorMesh = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.012, 8, 28), anchorMat);
    this.anchorMesh.rotation.x = Math.PI / 2;
    this.anchorMesh.visible = false;
    this.scene.add(this.anchorMesh);

    // 轨迹线
    const maxPoints = 96;
    this._trailArray = new Float32Array(maxPoints * 3);
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(this._trailArray, 3));
    trailGeo.setDrawRange(0, 0);
    this.trailLine = new THREE.Line(
      trailGeo,
      new THREE.LineBasicMaterial({ color: COLOR_TRAIL, transparent: true, opacity: 0.85 }),
    );
    this.trailLine.frustumCulled = false;
    this.trailLine.visible = false;
    this.scene.add(this.trailLine);
  }

  setConfig(config) {
    this.config = config;
  }

  setDisplayOptions({ showTrajectory, showAnchor } = {}) {
    if (showTrajectory !== undefined) this.showTrajectory = Boolean(showTrajectory);
    if (showAnchor !== undefined) this.showAnchor = Boolean(showAnchor);
  }

  triggerFlash(type) {
    this._flash = 1;
    this._flashType = type;
  }

  resize() {
    if (!this.renderer) return;
    const w = Math.max(2, this.canvas.clientWidth || this.canvas.parentElement?.clientWidth || 640);
    const h = Math.max(2, this.canvas.clientHeight || this.canvas.parentElement?.clientHeight || 360);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  update(dt, state) {
    if (!this._ready || !state) return;
    const pos = state.position;
    this.ballMesh.position.set(pos.x, pos.y, pos.z);
    if (state.quaternion) {
      this.ballMesh.quaternion.set(state.quaternion.x, state.quaternion.y, state.quaternion.z, state.quaternion.w);
    }
    // 接触阴影随高度变化
    const height = Math.max(0, pos.y - Number(this.config.ball.floor_y ?? 0));
    const scale = Math.max(0.45, 1.25 - height * 0.18);
    this.shadowMesh.position.set(pos.x, 0.009, pos.z);
    this.shadowMesh.scale.setScalar(scale);
    this.shadowMesh.material.opacity = Math.max(0.06, 0.36 - height * 0.075);

    // 锚点
    const anchor = state.anchor;
    const showAnchor = this.showAnchor && state.anchorVisible && anchor;
    this.anchorMesh.visible = Boolean(showAnchor);
    if (showAnchor) {
      this.anchorMesh.position.set(anchor.x, Math.max(0.05, anchor.y), anchor.z);
      const pulse = 1 + Math.sin(performance.now() / 260) * 0.08;
      this.anchorMesh.scale.setScalar(pulse);
    }

    // 轨迹
    const trail = state.trail || [];
    const showTrail = this.showTrajectory && trail.length >= 2;
    this.trailLine.visible = Boolean(showTrail);
    if (showTrail) {
      const n = Math.min(trail.length, this._trailArray.length / 3);
      const start = trail.length - n;
      for (let i = 0; i < n; i += 1) {
        const p = trail[start + i];
        this._trailArray[i * 3] = p.x;
        this._trailArray[i * 3 + 1] = p.y;
        this._trailArray[i * 3 + 2] = p.z;
      }
      const attr = this.trailLine.geometry.getAttribute('position');
      attr.needsUpdate = true;
      this.trailLine.geometry.setDrawRange(0, n);
    }

    // 命中/未命中视觉反馈（篮筐与篮网发光衰减）
    if (this._flash > 0) {
      this._flash = Math.max(0, this._flash - dt / 0.7);
      const k = this._flash;
      if (this._flashType === 'score') {
        this.rimMaterial.emissive.setRGB(0.15 * k, 0.85 * k, 0.35 * k);
        this.netMaterial.color.setRGB(0.85 + 0.15 * (1 - k), 0.88 + 0.12 * k, 0.93 - 0.3 * k);
      } else {
        this.rimMaterial.emissive.setRGB(0.25 * k, 0.25 * k, 0.3 * k);
        this.netMaterial.color.setRGB(0.84, 0.88, 0.93);
      }
    } else if (this._flashType) {
      this._flashType = null;
      this.rimMaterial.emissive.setRGB(0, 0, 0);
      this.netMaterial.color.setHex(COLOR_NET);
    }
  }

  render() {
    if (!this._ready) return;
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    if (!this._ready) return;
    try {
      this.renderer.dispose();
    } catch {
      /* ignore */
    }
  }
}

export const STAGE_COLORS = { COLOR_RIM, COLOR_ANCHOR, COLOR_SCORE };
