/** AI Air Basketball 桌面客户端主控：连接视觉服务、编排引擎与 UI/3D 舞台。 */
import { ConfigStore } from './core/config.js';
import { Diagnostics } from './core/diagnostics.js';
import { describeError, requestJSON } from './core/http.js';
import { VisionSocket } from './core/visionSocket.js';
import { VisionClient } from './cameralink/visionClient.js';
import { PreviewFeed } from './cameralink/previewFeed.js';
import { PhysicsWorld } from './basketball/physicsWorld.js';
import { InteractionEngine } from './core/engine.js';
import { InteractionStage } from './interaction/stage.js';
import { SimulatedSource } from './sim/simulatedSource.js';
import { Workbench } from './ui/workbench.js';
import { modeText, reasonText } from './ui/labels.js';
import { STATES } from './motion/stateMachine.js';
import { TRAINING_MODES } from './training/trainingSession.js';

const PROFILE_KEY = 'aab.profile.v1';

function loadProfile() {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    const p = raw ? JSON.parse(raw) : null;
    if (p && typeof p.center_x === 'number' && typeof p.half_width === 'number' && typeof p.half_height === 'number') return p;
    return null;
  } catch {
    return null;
  }
}

function saveProfile(profile) {
  try {
    if (profile) localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    else localStorage.removeItem(PROFILE_KEY);
  } catch {
    /* ignore */
  }
}

class App {
  constructor() {
    this.config = new ConfigStore();
    this.diag = new Diagnostics();
    this.ui = null;
    this.engine = null;
    this.physics = null;
    this.stage = null;
    this.clientInfo = {};
    this.client = new VisionClient(this.config.get('client.visionHttp'));
    this.socket = null;
    this.previewFeed = null;
    this.sim = new SimulatedSource({ fps: 30, onFrame: (frame, now) => this.onSimFrame(frame, now) });
    this.simMode = false;
    this.camera = { connected: false, device_id: null, width: 0, height: 0, fps: 0, error: null };
    this.cameraBusy = false;
    this.lastHealth = null;
    this.lastFrame = null;
    this.lastSnapshot = null;
    this.lastView = null;
    this.lastSummary = null;
    this.wsStatus = 'disconnected';
    this.everConnected = false;
    this.previewFps = 0;
    this.wsHz = 0;
    this.renderFps = 0;
    this.captureLatencyMs = null;
    this.pendingLatencyAt = null;
    this._previewReady = false;
    this._renderTimes = [];
    this._lastRaf = 0;
    this._lastRafHandled = 0;
    this._lastFallbackAt = 0;
    this._lastUiAt = 0;
    this._fallbackTimer = null;
    this._healthTimer = null;
    this._wsPausedTraining = false;
    this._camerasLoaded = false;
  }

  async init() {
    window.__airballApp = this;
    this.ui = new Workbench(this);

    // 客户端壳提供的本地信息（服务地址、数据/日志目录）
    try {
      const info = await requestJSON('/api/client-config', { timeoutMs: 2000 });
      this.clientInfo = info || {};
      if (info?.visionHttp) this.config.config.client.visionHttp = info.visionHttp;
      if (info?.visionWs) this.config.config.client.visionWs = info.visionWs;
    } catch {
      this.clientInfo = {};
    }
    this.client.setBaseUrl(this.config.get('client.visionHttp'));

    // 物理世界 + 交互引擎
    const cfg = this.config.snapshot();
    this.physics = new PhysicsWorld(cfg.basketball);
    this.engine = new InteractionEngine({
      config: cfg,
      physics: this.physics,
      now: () => performance.now(),
      onEvent: (type, payload) => this.onEngineEvent(type, payload),
      profile: loadProfile(),
    });
    if (this.engine.profile) {
      this.engine.dominantHand = this.engine.profile.dominant_hand || 'Right';
    }
    this.engine.setTrainingMode(TRAINING_MODES.SHOOTING);
    this.ui.bind();

    // 3D 舞台
    this.stage = new InteractionStage(this.ui.stageCanvas, {
      config: cfg.basketball,
      client: cfg.client,
    });
    this.physics.onImpact = event => this.stage.impact(event);
    if (this.stage.error) {
      this.diag.addError({ code: 'WEBGL_INIT_FAILED', message: '3D 视口初始化失败（WebGL 不可用）', hint: '请更新显卡驱动或启用 WebGL。' }, 'stage');
    }
    const ro = new ResizeObserver(() => {
      this.stage?.resize();
      this.ui.drawOverlay(this.lastFrame);
    });
    ro.observe(this.ui.el['stage-wrap']);
    ro.observe(this.ui.el['preview-wrap']);

    // 初始 UI 状态
    this.ui.el['sel-dominant'].value = this.engine.dominantHand;
    this.ui.el['chk-mirror'].checked = this.config.get('client.mirrorPreview', true) !== false;
    this.ui.setSimMode(false);

    // 视觉服务连接
    this._connectVision();

    // 健康轮询
    this.pollHealth();
    this._healthTimer = setInterval(() => this.pollHealth(), 1500);

    window.addEventListener('beforeunload', () => {
      try {
        this.socket?.disconnect();
        this.previewFeed?.stop();
        this.sim.stop();
        this.stage.dispose();
        ro.disconnect();
        if (this._fallbackTimer) clearInterval(this._fallbackTimer);
      } catch {
        /* ignore */
      }
    });

    requestAnimationFrame((ts) => this._loop(ts));
    // 窗口被遮挡/最小化时浏览器会暂停或节流 rAF；用定时器兜底推进物理与 UI，保证球物理与计时按真实时间进行
    this._fallbackTimer = setInterval(() => this._fallbackTick(), 33);

    // 可选外部骨骼流回放接口（仅在 URL 带 replay_ws 时启用；独立调度避免阻塞 init 主流程）
    setTimeout(() => {
      try {
        const qp = new URLSearchParams(location.search);
        const replayUrl = qp.get('replay_ws');
        if (replayUrl) this.startPoseReplay(replayUrl);
      } catch (err) {
        console.error('[replay] start failed', err);
      }
    }, 600);
  }

  _fallbackTick() {
    const now = performance.now();
    if (now - this._lastRafHandled > 300) {
      const dt = Math.min(0.1, Math.max(0.001, (now - (this._lastFallbackAt || now - 33)) / 1000));
      this._lastFallbackAt = now;
      this._tick(dt, now, false);
    } else {
      this._lastFallbackAt = now;
    }
  }

  // ---------- 视觉服务连接 ----------
  _connectVision() {
    const httpUrl = this.config.get('client.visionHttp');
    const wsUrl = this.config.get('client.visionWs');
    this.client.setBaseUrl(httpUrl);
    if (this.socket) {
      try {
        this.socket.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.socket = new VisionSocket({
      url: wsUrl,
      onFrame: (frame, now) => this.onSocketFrame(frame, now),
      onHealth: (health) => this._applyHealth(health),
      onStatus: (status) => this.onSocketStatus(status),
      onError: (err) => this.onSocketError(err),
    });
    this.socket.connect();

    if (this.previewFeed) this.previewFeed.stop();
    this.previewFeed = new PreviewFeed({
      baseUrl: httpUrl,
      targetFps: this.config.get('client.previewFps', 12),
      onFrame: (p) => this.onPreviewFrame(p),
      onError: (err) => {
        if (err.code !== 'PREVIEW_NOT_AVAILABLE') {
          this.diag.addError({ code: err.code, message: err.message, hint: err.recovery_hint }, 'preview');
        }
      },
    });
    this._previewReady = false;
    if (this.camera.connected && !this.simMode) this.previewFeed.start();

    // 拉取服务端配置（motion/mapping/basketball 为默认值，本地覆盖优先）
    this.client
      .config()
      .then((serverCfg) => {
        this.config.mergeServerConfig(serverCfg);
        this.applyConfig();
        this.diag.logEvent('CONFIG', `已同步服务端配置（${serverCfg?.service?.version || '--'}）`);
      })
      .catch(() => {
        /* 服务未启动时使用本地默认配置 */
      });
  }

  onSocketStatus(status) {
    const prev = this.wsStatus;
    this.wsStatus = status;
    if (status === 'connected') {
      this.everConnected = true;
      this.diag.logEvent('WS', '关键点流已连接');
      if (prev !== 'connected') this._refreshCameras();
    } else if (status === 'reconnecting' || status === 'disconnected') {
      if (!this.simMode && (prev === 'connected' || prev === 'stale') && this.engine?.training.isRunning) {
        const ok = this.engine.pauseResume(performance.now());
        if (ok) {
          this._wsPausedTraining = true;
          this.diag.logEvent('WS', '关键点流断开：训练已暂停');
        }
      }
    }
  }

  onSocketError(err) {
    this.diag.addError({ code: err.code, message: err.message, hint: err.hint }, 'ws');
  }

  onSocketFrame(frame, now) {
    if (this.simMode) return;
    if (this.wsStatus !== 'connected' && this.wsStatus !== 'stale') return;
    this.lastFrame = frame;
    const ts = Number(frame.capture_timestamp_ms || 0);
    if (ts > 0) {
      const latency = Date.now() - ts;
      if (latency >= 0 && latency < 3000) this.captureLatencyMs = latency;
    }
    this.wsHz = this.socket?.messageHz || 0;
    if (this.engine.machine.state === STATES.NO_CAMERA || this.engine.machine.state === STATES.ERROR) {
      this.engine.onCameraStarted(now);
    }
    this.engine.processFrame(frame, now);
    this.ui.drawOverlay(frame);
  }

  onSimFrame(frame, now) {
    if (!this.simMode) return;
    if (this.engine.machine.state === STATES.NO_CAMERA || this.engine.machine.state === STATES.ERROR) {
      this.engine.onCameraStarted(now);
    }
    this.lastFrame = frame;
    this.engine.processFrame(frame, now);
    this.ui.drawOverlay(frame);
  }

  onPreviewFrame(p) {
    if (this.simMode) return;
    const img = this.ui.el['preview-img'];
    img.src = p.url;
    img.classList.add('visible');
    this._previewReady = true;
    this.previewFps = p.fps;
  }

  async pollHealth() {
    try {
      const health = await this.client.health();
      this.lastHealth = health;
      this._applyHealth(health);
    } catch (err) {
      const info = describeError(err);
      if (this.lastHealth !== null || this.camera.connected) {
        this.diag.addError({ code: info.code, message: info.message, hint: info.hint }, 'health');
      }
      this.lastHealth = null;
      if (this.camera.connected && !this.simMode) {
        this._onCameraLost('vision_offline');
      }
    }
  }

  _applyHealth(health) {
    if (!health || !health.camera) return;
    const cam = health.camera;
    const wasConnected = this.camera.connected;
    this.camera = {
      connected: Boolean(cam.connected),
      device_id: cam.device_id,
      width: cam.width,
      height: cam.height,
      fps: Number(cam.fps || 0),
      error: cam.error || null,
    };
    if (cam.error) {
      this.diag.addError({ code: cam.error.error_code, message: cam.error.message, hint: cam.error.recovery_hint }, 'camera');
    }
    if (health.models?.error) {
      this.diag.addError({ code: health.models.error.error_code, message: health.models.error.message, hint: health.models.error.recovery_hint }, 'models');
    }
    if (this.simMode) return;
    if (this.camera.connected && !wasConnected) {
      this.engine.onCameraStarted(performance.now());
      // 稍等首帧预览生成后再开始拉取，避免刚启动时的 503
      setTimeout(() => {
        if (this.camera.connected && !this.simMode) this.previewFeed?.start();
      }, 600);
      this._refreshCameras();
    } else if (!this.camera.connected && wasConnected) {
      this._onCameraLost(cam.error?.error_code || 'camera_stopped');
    }
  }

  _onCameraLost(reason) {
    this.previewFeed?.stop();
    this._previewReady = false;
    const img = this.ui.el['preview-img'];
    img.classList.remove('visible');
    img.removeAttribute('src');
    this.camera.connected = false;
    this.lastFrame = null;
    this.ui.drawOverlay(null);
    this.engine.onCameraStopped(performance.now(), reason);
  }

  async _refreshCameras(attempt = 0) {
    try {
      const res = await this.client.cameras();
      const cameras = res.cameras || [];
      this._camerasLoaded = true;
      this.ui.setCameraList(cameras, res.selected ?? this.camera.device_id ?? 0);
      // 设备枚举冷启动较慢时自动重试，避免界面长期显示“未检测到摄像头”
      if (cameras.length === 0 && attempt < 2) {
        setTimeout(() => this._refreshCameras(attempt + 1), 1500);
      }
    } catch {
      /* 离线时由健康状态提示 */
      if (attempt < 2) setTimeout(() => this._refreshCameras(attempt + 1), 1500);
    }
  }

  // ---------- 用户操作 ----------
  async toggleCamera() {
    if (this.cameraBusy || this.simMode) return;
    if (this.camera.connected) await this.stopCamera();
    else await this.startCamera();
  }

  async startCamera() {
    if (this.cameraBusy) return;
    this.cameraBusy = true;
    try {
      const [w, h] = (this.ui.el['sel-resolution'].value || '1280x720').split('x').map(Number);
      const deviceId = Number(this.ui.el['sel-camera'].value || 0);
      const res = await this.client.startCamera({
        device_id: deviceId,
        width: w,
        height: h,
        target_fps: 30,
        mirror_preview: this.ui.el['chk-mirror'].checked,
      });
      this.lastHealth = res;
      this._applyHealth(res);
      this.diag.logEvent('CAMERA', `启动设备 ${deviceId} · ${w}×${h}`);
      this.ui.showToast('摄像头已启动', 'ok', 1500);
    } catch (err) {
      const info = describeError(err);
      this.diag.addError(info, 'camera');
      this.ui.showToast(`${info.message}${info.hint ? ` — ${info.hint}` : ''}`, 'error', 4200);
      await this._refreshCameras();
    } finally {
      this.cameraBusy = false;
    }
  }

  async stopCamera() {
    if (this.cameraBusy) return;
    this.cameraBusy = true;
    try {
      const res = await this.client.stopCamera();
      this.lastHealth = res;
      this._applyHealth(res);
      this.previewFeed?.stop();
      this._previewReady = false;
      this.ui.el['preview-img'].classList.remove('visible');
      this.diag.logEvent('CAMERA', '停止摄像头');
    } catch (err) {
      const info = describeError(err);
      this.diag.addError(info, 'camera');
      this.ui.showToast(info.message, 'error');
    } finally {
      this.cameraBusy = false;
    }
  }

  onCameraSelectChange() {
    /* 选择后在下一次启动摄像头时生效 */
  }

  onResolutionChange() {
    /* 选择后在下一次启动摄像头时生效 */
  }

  async setMirror(on) {
    this.config.set('client.mirrorPreview', Boolean(on));
    if (this.camera.connected && !this.simMode) {
      this.ui.showToast('正在按新的镜像设置重启摄像头…', 'info', 1500);
      await this.startCamera();
    }
    this.diag.logEvent('MIRROR', on ? '镜像预览开启（左右手语义保持用户真实左右）' : '镜像预览关闭');
  }

  setDominantHand(hand) {
    if (this.engine.training.isActive) {
      this.ui.el['sel-dominant'].value = this.engine.dominantHand;
      this.ui.showToast('训练进行中不能切换优势手，请先结束训练', 'error');
      return;
    }
    this.engine.setDominantHand(hand);
    this.sim.dominant = hand;
    if (this.engine.profile && !this.simMode) saveProfile(this.engine.profile);
    this.diag.logEvent('DOMINANT_HAND', hand === 'Left' ? '左手' : '右手');
    this.ui.showToast(this.engine.profile ? '优势手已切换，建议重新校准以校验左右手映射' : '优势手已切换', 'info');
    this.ui.drawOverlay(this.lastFrame);
  }

  setMode(mode) {
    if (this.engine.training.isActive) {
      this.ui.el['sel-mode'].value = this.engine.trainingMode;
      this.ui.showToast('训练进行中不能切换模式，请先结束训练', 'error');
      return;
    }
    if (!this.engine.setTrainingMode(mode)) return;
    this.diag.logEvent('MODE', modeText(mode));
    if (mode === TRAINING_MODES.MONITOR) this.ui.showToast('动作监控模式：仅显示骨架与动作特征，不启动篮球训练', 'info');
  }

  toggleCalibration() {
    const now = performance.now();
    if (this.engine.calibrator.active) {
      this.pendingStart = false;
      this.engine.cancelCalibration(now);
      this.diag.logEvent('CALIBRATION', '已取消');
      return;
    }
    if (this.engine.training.isActive) {
      this.ui.showToast('训练进行中不能校准，请先结束训练', 'error');
      return;
    }
    if (!this.engine.startCalibration(now)) {
      this.pendingStart = false;
      this.ui.showToast('当前状态无法开始校准：请先启动摄像头（或模拟数据模式）并确保已检测到人体', 'error', 3200);
      return;
    }
    if (this.simMode) this.sim.reset();
    this.diag.logEvent('CALIBRATION', `开始校准 · 优势手 ${this.engine.dominantHand === 'Left' ? '左手' : '右手'}`);
  }

  startTraining() {
    if (this.countdownUntil) {
      this.cancelStart();
      return;
    }
    const mode = this.ui.el['sel-mode'].value || this.engine.trainingMode;
    if (this.engine.training.isActive) return;
    if (mode === TRAINING_MODES.MONITOR) {
      this.ui.showToast('动作监控模式不启动篮球训练：请选择「空气运球练习」或「定点投篮练习」', 'info', 2800);
      return;
    }
    if (this.engine.machine.state === STATES.NO_CAMERA) {
      this.ui.expandPreview();
      this.ui.showToast('请先启动摄像头或开启模拟数据', 'info');
      return;
    }
    if (!this.engine.profile) {
      this.pendingStart = true;
      if (!this.engine.calibrator.active) this.toggleCalibration();
      return;
    }
    this.engine.setTrainingMode(mode);
    this.pendingStart = false;
    this.countdownUntil = performance.now() + 3000;
    this.stage?.camera?.skip();
    this.ui.countdown(3);
    if (this.simMode) this.sim.reset();
  }

  cancelStart() {
    this.pendingStart = false;
    this.countdownUntil = null;
    this.ui.countdown(0);
  }

  beginSession() {
    this.cancelStart();
    const now = performance.now();
    if (!this.engine.startTraining(now)) {
      const st = this.engine.machine.state;
      const msg = st === STATES.NO_CAMERA ? '请先启动摄像头' : st === STATES.NO_PERSON ? '未检测到人体，请站到画面中' : st === STATES.CALIBRATING ? '校准进行中，请稍候' : st === STATES.TRACKING_LOST ? '追踪丢失，请让手部回到画面' : `当前状态 ${st} 无法开始训练`;
      this.ui.showToast(msg, 'error');
    }
  }

  togglePause() {
    const now = performance.now();
    if (this.engine.pauseResume(now)) {
      this.ui.drawOverlay(this.lastFrame);
    }
  }

  endTraining() {
    if (!this.engine.training.isActive && this.engine.machine.state !== STATES.PAUSED) return;
    this.engine.endTraining(performance.now(), 'user_ended');
  }

  resetBall() {
    if (!this.engine.resetBall(performance.now())) {
      this.ui.showToast('当前状态无需重置篮球', 'info', 1400);
    }
  }

  setSimMode(on) {
    if (on === this.simMode) return;
    if (on && (this.camera.connected || this.cameraBusy)) {
      this.ui.setSimMode(false);
      this.ui.showToast('请先停止摄像头', 'info');
      return;
    }
    this.simMode = Boolean(on);
    const now = performance.now();
    this.engine.onCameraStopped(now, 'source_change');
    this.engine.setProfile(on ? null : loadProfile());
    this.sim.dominant = this.engine.dominantHand;
    this.previewFeed?.stop();
    this._previewReady = false;
    this.previewFps = 0;
    this.ui.el['preview-img'].classList.remove('visible');
    this.ui.el['preview-img'].removeAttribute('src');
    if (on) {
      this.sim.start();
      this.engine.onCameraStarted(now);
      this.ui.setSimMode(true);
      this.diag.logEvent('SIM', '进入模拟数据模式');
    } else {
      this.sim.stop();
      this.ui.setSimMode(false);
      this.lastFrame = null;
      this.ui.drawOverlay(null);
      this.diag.logEvent('SIM', '退出模拟数据模式');
      if (this.camera.connected) {
        this.engine.onCameraStarted(performance.now());
        this.previewFeed?.start();
      }
    }
  }

  async startPoseReplay(url) {
    if (this._liveCamWatchdog) { clearInterval(this._liveCamWatchdog); this._liveCamWatchdog = null; }
    if (this.camera.connected || this.cameraBusy) {
      try { await this.stopCamera(); } catch { /* ignore */ }
    }
    this.replayMode = true;
    this.setSimMode(true);
    // 停止内置合成源，改由外部 WebSocket 骨骼流驱动同一套 simFrame 管线
    this.sim.stop();
    if (this.replayWs) {
      try { this.replayWs.close(); } catch { /* ignore */ }
    }
    this.engine.setProfile({ dominant_hand: 'Right', center_x: 0.5, center_y: 0.45, half_width: 0.35, half_height: 0.35 });
    this.engine.setTrainingMode('SHOOTING');
    this.replayActionLog = [];

    const connect = () => {
      if (!this.replayMode) return;
      const ws = new WebSocket(url);
      this.replayWs = ws;
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (!msg || msg.type !== 'landmarks') return;
          const dom = msg.replay?.dominant === 'Left' ? 'Left' : 'Right';
          if (this.engine.dominantHand !== dom) this.engine.setDominantHand(dom);
          this.onSimFrame(msg, performance.now());
        } catch { /* ignore malformed frame */ }
      };
      ws.onclose = () => {
        if (this.replayMode) this.replayTimer = setTimeout(connect, 1500);
      };
    };
    connect();

    if (this._replayWatchdog) clearInterval(this._replayWatchdog);
    this._replayWatchdog = setInterval(() => {
      if (!this.replayMode) return;
      const eng = this.engine;
      // 回放不同机位视频时，横向腕速含相机投影偏移，降低横向增益减少偏左/偏右
      if (eng.config?.basketball?.shot && eng.config.basketball.shot.lateral_gain !== 0.10) {
        eng.config.basketball.shot.lateral_gain = 0.10;
      }
      const st = eng.machine.state;
      if (st === 'READY' || (st === 'TRACKING' && eng.profile)) {
        eng.startTraining(performance.now(), 'SHOOTING');
      }
      const la = eng.lastAction;
      if (la && la !== this._lastReplayAction) {
        this._lastReplayAction = la;
        this.replayActionLog.push({
          type: la.type,
          label: la.type === 'SHOT' ? '投篮释放' : la.type === 'DRIBBLE' ? '空气运球' : la.type,
          time: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        });
        if (this.replayActionLog.length > 15) this.replayActionLog.shift();
      }
      if (this.replayWs && this.replayWs.readyState === WebSocket.OPEN && this.pendingReplayCmd) {
        this.replayWs.send(JSON.stringify(this.pendingReplayCmd));
        this.pendingReplayCmd = null;
      }
    }, 200);
  }

  stopPoseReplay() {
    this.replayMode = false;
    if (this._replayWatchdog) { clearInterval(this._replayWatchdog); this._replayWatchdog = null; }
    if (this._liveCamWatchdog) { clearInterval(this._liveCamWatchdog); this._liveCamWatchdog = null; }
    if (this.replayTimer) { clearTimeout(this.replayTimer); this.replayTimer = null; }
    if (this.replayWs) { try { this.replayWs.close(); } catch { /* ignore */ } this.replayWs = null; }
    if (this.simMode) this.setSimMode(false);
  }

  async startLiveCameraDemo() {
    this.stopPoseReplay();
    await this.startCamera();
    this.engine.setProfile({ dominant_hand: 'Right', center_x: 0.5, center_y: 0.45, half_width: 0.35, half_height: 0.35 });
    this.engine.setTrainingMode('SHOOTING');
    if (this._liveCamWatchdog) clearInterval(this._liveCamWatchdog);
    this._liveCamWatchdog = setInterval(() => {
      if (this.replayMode || this.simMode || !this.camera.connected) return;
      const eng = this.engine;
      if (eng.machine.state === 'READY' || (eng.machine.state === 'TRACKING' && eng.profile)) {
        eng.startTraining(performance.now(), 'SHOOTING');
      }
    }, 300);
  }

  applyConfig() {
    const snap = this.config.snapshot();
    this.engine?.applyConfig(snap);
    this.stage?.setConfig(snap.basketball, snap.client);
    this.previewFeed?.setTargetFps(snap.client.previewFps);
    const http = snap.client.visionHttp;
    const ws = snap.client.visionWs;
    if ((this.client.baseUrl !== String(http).replace(/\/$/, '')) || (this.socket && this.socket.url !== ws)) {
      this.diag.logEvent('CONFIG', '服务地址变更，重新连接视觉服务');
      this._connectVision();
    }
    this.ui.drawOverlay(this.lastFrame);
  }

  // ---------- 引擎事件 ----------
  onEngineEvent(type, payload) {
    const now = performance.now();
    switch (type) {
      case 'STATE_CHANGE': {
        this.diag.logEvent('STATE', `${payload.from} → ${payload.to} · ${reasonText(payload.reason)}`);
        if (payload.to === STATES.TRACKING_LOST) {
          this.ui.showFeedback('追踪丢失 · 动作已暂停', 'warn', 1800);
        } else if (payload.to === STATES.NO_PERSON && payload.reason === 'person_lost') {
          this.ui.showFeedback('未检测到人体', 'warn', 1500);
        } else if (payload.to === STATES.PAUSED) {
          this.ui.showFeedback('已暂停', 'warn', 1400);
        }
        break;
      }
      case 'ACTION': {
        this.pendingLatencyAt = payload.latencyAt ?? now;
        if (payload.type === 'DRIBBLE') {
          this.diag.logEvent('ACTION', `空气运球 · 向下位移 ${payload.features.downward_displacement} · 向下速度 ${payload.features.downward_speed}/s`);
          this.ui.showFeedback('空气运球', 'action', 850);
        } else if (payload.type === 'SHOT') {
          const v = payload.releaseVelocity || {};
          const f3 = payload.features || {};
          const form = payload.shotForm;
          const worldText = f3.world_available
            ? ` · 3D 出手 ${Number(f3.wrist_height_m).toFixed(2)}m · 肘角 ${Math.round(Number(f3.elbow_angle_3d_deg) || 0)}° · 伸展 ${Number(f3.arm_extension || 0).toFixed(2)}`
            : '';
          this.diag.logEvent('ACTION', `投篮释放 · 向上速度 ${f3.upward_wrist_speed}/s · 伸肘 ${f3.elbow_extension_delta_deg}°${worldText} · v=(${v.x}, ${v.y}, ${v.z})`);
          const label = form?.available ? `投篮释放 · 动作分 ${form.score}（${form.level}）` : '投篮释放';
          this.ui.showFeedback(label, 'action', 1100);
          if (form?.available && form.tips?.length) {
            this.diag.logEvent('FORM', form.tips.join('；'));
          }
        }
        break;
      }
      case 'SHOT_FORM': {
        const form = payload.form;
        if (form?.available) {
          this.ui.showFeedback(`出手动作 ${form.score} 分 · ${form.level}`, form.score >= 65 ? 'action' : 'warn', 1400);
          if (form.tips?.length) this.diag.logEvent('FORM', `出手动作 ${form.score} 分 · ${form.tips.join('；')}`);
        }
        break;
      }
      case 'SCORED': {
        this.stage?.impact({ kind: 'score', speed: 4, position: payload.position });
        this.ui.showFeedback(this.engine.training.streak > 1 ? `${this.engine.training.streak} 连中  +1` : '命中  +1', 'score', 1500);
        this.diag.logEvent('SCORED', `球心穿过篮筐 · 水平偏移 ${Number(payload.horizontal_offset || 0).toFixed(2)}`);
        break;
      }
      case 'MISSED': {
        const offset = payload.position.x * (this.lastFrame?.image?.mirrored === false ? -1 : 1);
        this.ui.showFeedback(`未命中 · ${Math.abs(offset) > 0.25 ? (offset > 0 ? '偏右' : '偏左') : reasonText(payload.reason)}`, 'miss', 1800);
        this.diag.logEvent('MISSED', reasonText(payload.reason));
        break;
      }
      case 'BALL_REATTACHED': {
        this.diag.logEvent('BALL', '反弹后重新接住');
        this.ui.showFeedback('重新接住', 'info', 800);
        break;
      }
      case 'DRIBBLE_TIMEOUT': {
        this.diag.logEvent('BALL', '运球超时，重置到手中');
        this.ui.showFeedback('未接到球 · 已重置到手中', 'warn', 1500);
        break;
      }
      case 'BALL_RESET': {
        this.diag.logEvent('BALL', '结算后重置');
        break;
      }
      case 'CALIBRATION_STARTED': {
        this.ui.showFeedback('校准开始', 'info', 1200);
        break;
      }
      case 'CALIBRATION_SUCCESS': {
        if (!this.simMode) saveProfile(payload.profile);
        this.diag.logEvent('CALIBRATION', `成功 · 优势手 ${payload.profile.dominant_hand === 'Left' ? '左手' : '右手'} · 有效半宽 ${payload.profile.half_width}`);
        this.ui.showFeedback('校准完成', 'info', 1800);
        if (this.pendingStart) this.startTraining();
        break;
      }
      case 'CALIBRATION_FAILED': {
        this.cancelStart();
        this.diag.addError({ code: 'CALIBRATION_FAILED', message: `校准失败：${payload.message || ''}`, hint: '请保持自然站立、主要关节完整入镜后重试。' }, 'calibration');
        this.diag.logEvent('CALIBRATION', `失败 · ${reasonText(payload.reason)}`);
        this.ui.showToast(`校准失败：${payload.message || ''}`, 'error', 3200);
        break;
      }
      case 'TRAINING_STARTED': {
        if (this.simMode) this.sim.reset(payload.mode);
        this.diag.resetLatency();
        this.lastSummary = null;
        this.diag.logEvent('TRAINING', `开始 ${modeText(payload.mode)}${payload.simulated ? '（模拟数据）' : ''}`);
        this.ui.showFeedback('训练开始', 'info', 1300);
        break;
      }
      case 'TRAINING_PAUSED': {
        if (this.simMode) this.sim.setPaused(true);
        this.diag.logEvent('TRAINING', '暂停');
        this.ui.showFeedback('已暂停', 'warn', 1300);
        break;
      }
      case 'TRAINING_RESUMED': {
        this.sim.setPaused(false);
        this.diag.logEvent('TRAINING', '继续');
        this.ui.showFeedback('继续训练', 'info', 1100);
        break;
      }
      case 'TRAINING_ENDED': {
        this.sim.setPaused(false);
        const stats = payload.summary || {};
        this.diag.logEvent('TRAINING', `结束 · 运球 ${stats.dribbles ?? 0} · 出手 ${stats.shots ?? 0} · 命中 ${stats.makes ?? 0}`);
        if (stats.status === 'ended') {
          this.lastSummary = this.buildSummary();
          if (payload.reason === 'user_ended' || payload.reason === 'camera_stopped' || payload.reason === 'vision_offline') {
            setTimeout(() => this.ui.openSummary(), 260);
          }
        }
        break;
      }
      case 'TRACKING_LOST': {
        this.ui.showFeedback('追踪丢失 · 动作已暂停', 'warn', 1800);
        break;
      }
      case 'TRACKING_RECOVERED': {
        this.ui.showFeedback('追踪恢复', 'info', 1200);
        break;
      }
      case 'CAMERA_STOPPED': {
        this.cancelStart();
        this.diag.logEvent('CAMERA', `停止（${payload.reason}）`);
        break;
      }
      case 'DOMINANT_HAND': {
        this.ui.el['sel-dominant'].value = payload.hand;
        break;
      }
      default:
        break;
    }
  }

  // ---------- 摘要 ----------
  performanceSummary() {
    const lat = this.diag.latencyStats();
    const metrics = this.lastHealth?.metrics || {};
    return {
      camera_fps: this.camera.connected ? Number((this.camera.fps || 0).toFixed(1)) : null,
      inference_ms: metrics.inference_ms ?? null,
      landmark_hz: this.simMode ? 30 : (this.wsHz || metrics.landmark_hz || null),
      preview_fps: this.previewFps || null,
      render_fps: Number((this.renderFps || 0).toFixed(1)),
      action_latency_p50_ms: lat.p50,
      action_latency_p95_ms: lat.p95,
      action_latency_samples: lat.count,
      capture_to_receive_ms: this.captureLatencyMs,
      simulated: this.simMode,
    };
  }

  buildSummary() {
    const base = this.engine.training.summary({
      performance: this.performanceSummary(),
      calibration: this.engine.profile,
      appVersion: this.clientInfo.version || '1.0.0',
    });
    return { ...base, created_at: new Date().toISOString() };
  }

  getSummary(forSave = false) {
    if (this.lastSummary) return this.lastSummary;
    const live = this.engine.training.liveStats();
    if (live.status === 'idle') return null;
    return this.buildSummary();
  }

  // ---------- 渲染循环 ----------
  _loop(ts) {
    requestAnimationFrame((t) => this._loop(t));
    if (!this._lastRaf) this._lastRaf = ts;
    const now = performance.now();
    const gap = now - this._lastRafHandled;
    // 若 rAF 刚被节流恢复（间隔 > 300ms），说明兜底定时器已在推进物理，本次只渲染不重复推进
    const dt = gap > 300 ? 0 : Math.min(0.1, Math.max(0, (ts - this._lastRaf) / 1000));
    this._lastRaf = ts;
    this._lastRafHandled = now;
    this._tick(dt, now, true);
  }

  _tick(dt, now, render) {
    if (render) {
      this._renderTimes.push(now);
      while (this._renderTimes.length && now - this._renderTimes[0] > 1000) this._renderTimes.shift();
      this.renderFps = this._renderTimes.length;
    }

    if (this.countdownUntil) {
      if (now >= this.countdownUntil) this.beginSession();
      else this.ui.countdown(Math.ceil((this.countdownUntil - now) / 1000));
    }
    const renderState = this.engine.updatePhysics(dt, now);
    const fresh = this.simMode || (this.wsStatus === 'connected' && now - this.socket.lastFrameAt < 300);
    const anchorVisible = fresh && this.engine.anchorValid && !this.engine.machine.trackingLost;
    this.stage?.update(dt, {
      ...renderState,
      active: this.engine.training.isActive,
      paused: this.engine.machine.isPaused(),
      dominant: this.engine.dominantHand,
      frame: this.lastFrame,
      tracked: fresh && this.lastFrame && this.engine.tracking.valid && !this.engine.machine.trackingLost,
      stats: this.engine.training.liveStats(),
      anchor: this.engine.anchorStage,
      anchorVisible,
    });
    if (render) this.stage?.render(dt);

    if (this.pendingLatencyAt !== null) {
      this.diag.recordLatency(now - this.pendingLatencyAt);
      this.pendingLatencyAt = null;
    }

    if (now - this._lastUiAt >= 100) {
      this._lastUiAt = now;
      this._refreshUi(now);
    }
  }

  _refreshUi(now) {
    const snapshot = this.engine.snapshot(now);
    const hf = this.lastFrame?.features?.hands?.[this.engine.dominantHand] || null;
    const view = {
      health: this.lastHealth,
      socketStatus: this.wsStatus,
      camera: this.camera,
      snapshot,
      previewFps: this.previewFps,
      wsHz: this.wsHz,
      renderFps: this.renderFps,
      diag: this.diag,
      simMode: this.simMode,
      config: this.config.snapshot(),
      previewReady: this._previewReady,
      everConnected: this.everConnected,
      handFeature: hf,
      captureLatencyMs: this.captureLatencyMs,
    };
    this.lastView = view;
    this.ui.update(view);
    if (this.ui.settings.isOpen) this.ui.settings.refreshDiagnostics();
  }
}

const app = new App();
window.__aabApp = app;
app.init().catch((err) => {
  console.error('[app] init failed', err);
  const el = document.getElementById('error-banner');
  if (el) {
    el.hidden = false;
    el.textContent = `客户端初始化失败：${err?.message || err}`;
  }
});
