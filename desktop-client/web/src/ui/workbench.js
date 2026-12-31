/** 主工作台 UI：DOM 绑定与刷新（只呈现状态，不计算动作规则/物理）。 */
import { formatDuration } from '../core/clock.js';
import { drawOverlay } from './overlay.js';
import { reasonText, stateMeta } from './labels.js';
import { FloatingPreview, icon } from './preview.js';
import { SettingsPanel } from './settings.js';
import { SummaryModal } from './summary.js';

function $(id) {
  return document.getElementById(id);
}

export class Workbench {
  constructor(app) {
    this.app = app;
    this.el = {};
    this._feedbackTimer = null;
    this._toastTimer = null;
    this._lastErrorKey = '';
    this._initElements();
    this.settings = new SettingsPanel(app);
    this.summary = new SummaryModal(app);
  }

  _initElements() {
    for (const el of document.querySelectorAll('[id]')) this.el[el.id] = el;
    for (const el of document.querySelectorAll('[data-icon]')) icon(el, el.dataset.icon);
    for (const el of document.querySelectorAll('button[title]')) el.setAttribute('aria-label', el.title);
    this.preview = new FloatingPreview(this.app);
    this.overlayCanvas = $('overlay-canvas');
    this.stageCanvas = $('stage-canvas');
  }

  bind() {
    const app = this.app;
    const e = this.el;
    this.modes = document.querySelectorAll('[data-mode]');
    for (const button of this.modes) button.onclick = () => {
      e['sel-mode'].value = button.dataset.mode;
      app.setMode(button.dataset.mode);
    };
    e.skip.onclick = () => app.stage?.camera?.skip();
    e.fullscreen.onclick = async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch { this.showToast('当前窗口不支持全屏', 'warn'); }
    };
    document.addEventListener('fullscreenchange', () => {
      e.fullscreen.title = document.fullscreenElement ? '退出全屏' : '全屏';
      e.fullscreen.setAttribute('aria-label', e.fullscreen.title);
      icon(e.fullscreen.firstElementChild, document.fullscreenElement ? 'minimize' : 'maximize');
    });
    e['btn-camera'].addEventListener('click', () => app.toggleCamera());
    e['sel-camera'].addEventListener('change', () => app.onCameraSelectChange());
    e['sel-resolution'].addEventListener('change', () => app.onResolutionChange());
    e['chk-mirror'].addEventListener('change', () => app.setMirror(e['chk-mirror'].checked));
    e['sel-dominant'].addEventListener('change', () => app.setDominantHand(e['sel-dominant'].value));
    e['sel-mode'].addEventListener('change', () => app.setMode(e['sel-mode'].value));
    e['btn-calibrate'].addEventListener('click', () => app.toggleCalibration());
    e['btn-train'].addEventListener('click', () => app.startTraining());
    e['btn-pause'].addEventListener('click', () => app.togglePause());
    e['btn-end'].addEventListener('click', () => app.endTraining());
    e['btn-reset'].addEventListener('click', () => app.resetBall());
    e['chk-sim'].addEventListener('change', () => app.setSimMode(e['chk-sim'].checked));
    e['chk-anchor-overlay'].addEventListener('change', () => this.drawOverlay(app.lastFrame));
    e['btn-settings'].addEventListener('click', () => this.openSettings());
    e['btn-summary'].addEventListener('click', () => this.openSummary());

    e['btn-settings-close'].addEventListener('click', () => this.closeSettings());
    e['settings-backdrop'].addEventListener('click', () => this.closeSettings());
    e['btn-settings-apply'].addEventListener('click', () => this.settings.apply());
    e['btn-settings-reset'].addEventListener('click', () => this.settings.reset());

    e['btn-summary-close'].addEventListener('click', () => this.closeSummary());
    e['summary-backdrop'].addEventListener('click', (ev) => {
      if (ev.target === e['summary-backdrop']) this.closeSummary();
    });
    e['btn-summary-save'].addEventListener('click', () => this.summary.saveCurrent());
    e['btn-summary-refresh'].addEventListener('click', () => this.summary.refreshSaved());

    window.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        this.closeSettings();
        this.closeSummary();
        app.stage?.camera?.skip();
        if (app.countdownUntil) app.cancelStart();
      }
    });
  }

  countdown(n) {
    const el = this.el.countdown;
    if (el.textContent === String(n)) return;
    el.hidden = !n;
    el.textContent = String(n);
    if (n) el.animate([{ opacity: 0, scale: 1.35 }, { opacity: 1, scale: 1 }], 240);
  }

  expandPreview() {
    this.preview.save({ folded: false });
  }

  setSimMode(on) {
    this.el['chk-sim'].checked = Boolean(on);
    this.el['pill-sim'].hidden = !on;
    this.el['sim-watermark'].hidden = !on;
  }

  setCameraList(devices, selected) {
    const sel = this.el['sel-camera'];
    const current = selected !== null && selected !== undefined ? String(selected) : sel.value;
    sel.innerHTML = '';
    if (!devices || devices.length === 0) {
      const opt = document.createElement('option');
      opt.value = '0';
      opt.textContent = '未检测到摄像头';
      sel.appendChild(opt);
      return;
    }
    for (const d of devices) {
      const opt = document.createElement('option');
      opt.value = String(d.device_id);
      opt.textContent = `${d.name}${d.available === false ? '（不可用）' : ''}`;
      sel.appendChild(opt);
    }
    if ([...sel.options].some((o) => o.value === current)) sel.value = current;
  }

  showFeedback(text, kind = 'info', durationMs = 1600) {
    const el = this.el['stage-feedback'];
    el.textContent = text;
    el.dataset.kind = kind;
    el.hidden = false;
    el.animate([{ opacity: 0, translate: '0 12px' }, { opacity: 1, translate: '0 0' }], 190);
    if (this._feedbackTimer) clearTimeout(this._feedbackTimer);
    this._feedbackTimer = setTimeout(() => {
      el.hidden = true;
    }, durationMs);
  }

  showToast(text, kind = 'info', durationMs = 2600) {
    const el = this.el.toast;
    el.textContent = text;
    el.dataset.kind = kind;
    el.hidden = false;
    if (this._toastTimer) clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      el.hidden = true;
    }, durationMs);
  }

  setError(error) {
    const el = this.el['error-banner'];
    if (!error) {
      this._lastErrorKey = '';
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    const key = `${error.code}|${error.message}|${error.hint || ''}`;
    if (key === this._lastErrorKey) return;
    this._lastErrorKey = key;
    el.hidden = false;
    el.innerHTML = '';
    const code = document.createElement('span');
    code.className = 'code';
    code.textContent = `[${error.code || 'ERROR'}]`;
    const msg = document.createElement('span');
    msg.textContent = error.message || '';
    el.appendChild(code);
    el.appendChild(msg);
    if (error.hint) {
      const hint = document.createElement('div');
      hint.className = 'hint';
      hint.textContent = `建议：${error.hint}`;
      el.appendChild(hint);
    }
  }

  setPill(el, valueEl, tone, text) {
    el.dataset.tone = tone;
    if (valueEl) valueEl.textContent = text;
  }

  update(view) {
    const e = this.el;
    const { health, socketStatus, camera, snapshot, previewFps, wsHz, renderFps, diag, simMode, config, previewReady } = view;
    const snap = snapshot || {};
    const tracking = snap.tracking || {};
    const training = snap.training || {};
    const ball = snap.ball || {};
    const cal = snap.calibration || {};

    // ---- 顶栏状态 ----
    let visionTone = 'warn';
    let visionText = '连接中';
    if (socketStatus === 'connected' && health) { visionTone = 'ok'; visionText = '在线'; }
    else if (socketStatus === 'stale' && health) { visionTone = 'ok'; visionText = '在线 · 无画面'; }
    else if (socketStatus === 'reconnecting') { visionTone = 'warn'; visionText = '重连中'; }
    else if (socketStatus === 'disconnected') { visionTone = 'err'; visionText = '离线'; }
    this.setPill(e['pill-vision'], e['pill-vision-v'], visionTone, visionText);

    const camConnected = Boolean(camera?.connected);
    if (simMode) this.setPill(e['pill-camera'], e['pill-camera-v'], 'info', '模拟数据源');
    else if (camConnected) this.setPill(e['pill-camera'], e['pill-camera-v'], 'ok', `运行中 ${camera.width}×${camera.height}`);
    else if (camera?.error) this.setPill(e['pill-camera'], e['pill-camera-v'], 'err', '异常');
    else this.setPill(e['pill-camera'], e['pill-camera-v'], 'idle', '未启动');

    if (!snap.state || snap.state === 'NO_CAMERA') this.setPill(e['pill-tracking'], e['pill-tracking-v'], 'idle', '等待');
    else if (tracking.person && tracking.hand) this.setPill(e['pill-tracking'], e['pill-tracking-v'], 'ok', '追踪正常');
    else if (tracking.person) this.setPill(e['pill-tracking'], e['pill-tracking-v'], 'warn', '手部未检测');
    else this.setPill(e['pill-tracking'], e['pill-tracking-v'], 'warn', '未检测到人体');

    const meta = stateMeta(snap.state || 'NO_CAMERA');
    this.setPill(e['pill-state'], e['pill-state-v'], meta.tone, `${meta.zh} · ${meta.en}`);

    // ---- 预览区 ----
    const placeholder = e['preview-placeholder'];
    const img = e['preview-img'];
    if (simMode) {
      placeholder.hidden = true;
      img.classList.remove('visible');
      e['preview-tag'].hidden = true;
    } else if (camConnected) {
      placeholder.hidden = true;
      if (previewReady) {
        img.classList.add('visible');
        e['preview-tag'].hidden = true;
      } else {
        img.classList.remove('visible');
        e['preview-tag'].hidden = false;
        e['preview-tag'].textContent = '等待画面…';
      }
    } else {
      placeholder.hidden = false;
      img.classList.remove('visible');
      e['preview-tag'].hidden = true;
      e['ph-title'].textContent = camera?.error ? '摄像头不可用' : '摄像头未启动';
    }

    // ---- 动作监控指标 ----
    e['m-person'].textContent = tracking.person ? '已检测' : (snap.state === 'NO_CAMERA' ? '--' : '未检测');
    e['m-person'].className = `v ${tracking.person ? 'good' : 'warn'}`;
    e['m-pose-conf'].textContent = tracking.person ? tracking.poseConfidence.toFixed(2) : '--';
    e['m-hands'].textContent = snap.state && snap.state !== 'NO_CAMERA'
      ? `L ${tracking.hand && snap.dominantHand === 'Left' ? '✓' : '—'} / R ${tracking.hand && snap.dominantHand === 'Right' ? '✓' : '—'}`
      : '--';
    e['m-hand-conf'].textContent = tracking.hand || tracking.handConfidence ? `${tracking.handConfidence.toFixed(2)}${tracking.handSource === 'pose_wrist_fallback' ? ' 回退' : ''}` : '--';
    e['m-hand-conf'].className = `v mono ${tracking.hand ? 'good' : (tracking.handSource === 'pose_wrist_fallback' ? 'warn' : '')}`;
    const hf = view.handFeature;
    e['m-velocity'].textContent = hf?.palm_velocity_2d ? `[${hf.palm_velocity_2d[0].toFixed(2)}, ${hf.palm_velocity_2d[1].toFixed(2)}]` : '--';
    e['m-elbow'].textContent = hf?.elbow_angle_deg ? `${Number(hf.elbow_angle_deg).toFixed(0)}°` : '--';
    if (e['m-world']) {
      const has3d = hf?.world_available !== false && Array.isArray(hf?.wrist_world);
      e['m-world'].textContent = has3d
        ? `${Number(hf.wrist_height_m) >= 0 ? '+' : ''}${Number(hf.wrist_height_m).toFixed(2)}m / ${Number(hf.elbow_angle_3d_deg || 0).toFixed(0)}°`
        : '--';
    }

    // ---- 校准条 ----
    const calStatus = e['cal-status'];
    const calPrompt = e['cal-prompt'];
    e['calibration-bar'].hidden = !cal.active;
    this.preview.calibrate(cal.active, (cal.phase === 'verify_hand' ? 0.5 : 0) + (cal.progress || 0) / 2);
    if (cal.active) {
      calStatus.textContent = `校准中 · ${cal.phase === 'verify_hand' ? '举手校验' : '站姿采样'} ${Math.round((cal.progress || 0) * 100)}%`;
      calStatus.className = 'cal-status warn';
      calPrompt.textContent = cal.prompt || '请保持自然站立…';
      calPrompt.className = 'cal-prompt active';
    } else if (cal.phase === 'failed' && cal.failure) {
      calStatus.textContent = '校准失败';
      calStatus.className = 'cal-status err';
      calPrompt.textContent = `${cal.failure.message || '校准失败'}（${reasonText(cal.failure.reason)}）`;
      calPrompt.className = 'cal-prompt error';
    } else if (snap.calibrated && snap.profile) {
      calStatus.textContent = '已校准';
      calStatus.className = 'cal-status ok';
      calPrompt.textContent = `优势手：${snap.profile.dominant_hand === 'Left' ? '左手' : '右手'} · 肩宽 ${Number(snap.profile.shoulder_width).toFixed(2)} · 有效半宽 ${Number(snap.profile.half_width).toFixed(2)} · 校准于 ${new Date(snap.profile.calibrated_at || Date.now()).toLocaleTimeString('zh-CN', { hour12: false })}`;
      calPrompt.className = 'cal-prompt';
    } else {
      calStatus.textContent = '未校准';
      calStatus.className = 'cal-status';
      calPrompt.textContent = '请先完成站位校准：自然站立采样 → 举起优势手校验左右映射。';
      calPrompt.className = 'cal-prompt';
    }

    e.skip.hidden = !this.app.stage?.camera?.entering;

    // ---- 舞台调试 ----
    const debugVisible = config?.client?.showDebugPanel !== false;
    e['stage-debug'].style.display = debugVisible ? '' : 'none';
    if (ball.position) {
      e['dbg-pos'].textContent = `${ball.position.x.toFixed(2)}, ${ball.position.y.toFixed(2)}, ${ball.position.z.toFixed(2)}`;
      e['dbg-vel'].textContent = `${ball.speed.toFixed(2)} (${ball.velocity.x.toFixed(1)}, ${ball.velocity.y.toFixed(1)}, ${ball.velocity.z.toFixed(1)})`;
      e['dbg-trigger'].textContent = reasonText(ball.lastTriggerReason);
      e['dbg-anchor'].textContent = snap.anchorStage ? `${snap.anchorStage.x.toFixed(2)}, ${snap.anchorStage.y.toFixed(2)}, ${snap.anchorStage.z.toFixed(2)}${snap.anchorValid ? '' : '（保持）'}` : '--';
    }

    // ---- 训练数据 ----
    e['st-duration'].textContent = formatDuration(training.duration_sec || 0);
    for (const key of ['dribbles', 'shots', 'makes', 'accuracy']) {
      const label = e[`st-${key}`];
      const text = key === 'accuracy' ? (training[key] == null ? '--' : `${+(training[key] * 100).toFixed(1)}%`) : String(training[key] ?? 0);
      if (label.textContent !== text) {
        label.textContent = text;
        label.animate([{ translate: '0 8px', opacity: 0 }, { translate: '0 -3px', color: '#ff732f' }, { translate: '0 0' }], 300);
      }
    }
    e['st-quality'].textContent = training.tracking_quality === undefined ? '--' : `${Math.round((training.tracking_quality || 0) * 100)}%`;

    // ---- 诊断 ----
    const metrics = health?.metrics || {};
    e['dg-camfps'].textContent = simMode ? '模拟 30' : (camera?.connected ? (camera.fps || 0).toFixed(1) : '--');
    e['dg-infer'].textContent = metrics.inference_ms ? `${Number(metrics.inference_ms).toFixed(1)} ms` : (simMode ? '模拟 0 ms' : '--');
    e['dg-hz'].textContent = simMode ? '30 Hz' : (wsHz ? `${wsHz} Hz` : (metrics.landmark_hz ? `${Number(metrics.landmark_hz).toFixed(1)} Hz` : '--'));
    e['dg-preview'].textContent = simMode ? '--' : (previewFps ? `${previewFps.toFixed(1)}` : '--');
    e['dg-render'].textContent = renderFps ? renderFps.toFixed(1) : '--';
    const lat = diag?.latencyStats ? diag.latencyStats() : { p95: null };
    e['dg-latency'].textContent = lat.p95 !== null && lat.p95 !== undefined ? `${lat.p95} ms` : '--';

    // ---- 控件状态 ----
    const trainingActive = Boolean(training.status === 'running' || training.status === 'paused');
    const paused = snap.paused || training.status === 'paused';
    const counting = !!this.app.countdownUntil;
    e.app.classList.toggle('playing', trainingActive);
    e.app.classList.toggle('connected', camConnected || simMode);
    e.paused.hidden = !paused;
    e['btn-camera'].lastElementChild.textContent = camConnected ? '停止摄像头' : '启动摄像头';
    e['btn-camera'].hidden = simMode;
    e['chk-sim'].disabled = trainingActive || counting || cal.active || this.app.cameraBusy || (camConnected && !simMode);
    e['btn-camera'].setAttribute('aria-label', e['btn-camera'].lastElementChild.textContent);
    e['btn-camera'].disabled = Boolean(this.app.cameraBusy) || simMode;
    e['sel-camera'].disabled = camConnected || simMode;
    e['sel-resolution'].disabled = camConnected || simMode;
    e['chk-mirror'].disabled = simMode;

    e['btn-calibrate'].lastElementChild.textContent = cal.active ? '取消校准' : snap.calibrated ? '重新校准' : '站位校准';
    e['btn-calibrate'].disabled = snap.state === 'NO_CAMERA' || trainingActive || counting;
    e['sel-dominant'].disabled = trainingActive || cal.active || counting;
    e['sel-mode'].disabled = trainingActive || counting || cal.active;
    e['sel-mode'].value = snap.trainingMode || e['sel-mode'].value;
    e['sel-dominant'].value = snap.dominantHand || 'Right';

    const mode = snap.trainingMode || 'MONITOR';
    for (const button of this.modes) {
      button.hidden = trainingActive || counting;
      button.disabled = cal.active;
      button.setAttribute('aria-pressed', String(mode === button.dataset.mode));
    }
    e['btn-train'].hidden = trainingActive || mode === 'MONITOR';
    e['btn-train'].disabled = cal.active;
    e['btn-train'].lastElementChild.textContent = counting ? '取消' : '开始训练';
    for (const id of ['btn-pause', 'btn-end', 'btn-reset']) e[id].hidden = !trainingActive;
    e['btn-pause'].disabled = !trainingActive;
    e['btn-pause'].lastElementChild.textContent = paused ? '继续' : '暂停';
    icon(e['btn-pause'].firstElementChild, paused ? 'play' : 'pause');
    e['btn-end'].disabled = !trainingActive && snap.state !== 'PAUSED';
    e['btn-reset'].disabled = !(snap.state && ['BALL_ATTACHED', 'DRIBBLING', 'BALL_IN_FLIGHT', 'SCORED', 'MISSED'].includes(snap.state)) || paused;

    // ---- 错误条 ----
    const serverErr = camera?.error || health?.errors?.find((x) => x.error_code === 'MODEL_LOAD_FAILED') || health?.models?.error || null;
    const wsErr = socketStatus === 'reconnecting' ? { code: 'WS_CONNECTION_LOST', message: '关键点数据流已断开，正在自动重连…', hint: '动作触发已暂停；若持续失败请重启视觉服务。' } : null;
    const offlineErr = socketStatus === 'offline' || (socketStatus === 'disconnected' && view.everConnected === false) ? { code: 'VISION_SERVICE_OFFLINE', message: '视觉服务未连接', hint: '请运行 start_windows.bat，或查看 logs/vision-service.log。' } : null;
    this.setError(this.app.stage?.error ? { code: 'WebGL', message: '3D 场馆初始化失败，请启用硬件加速' } : simMode ? null : serverErr || wsErr || offlineErr);

    // ---- 事件行 ----
    const lastEvent = diag?.events?.[0];
    if (lastEvent) {
      const t = new Date(lastEvent.timestamp).toLocaleTimeString('zh-CN', { hour12: false });
      e['event-line'].textContent = `${t} · ${lastEvent.type} · ${lastEvent.detail}`;
    }
  }

  drawOverlay(frame) {
    const app = this.app;
    drawOverlay(this.overlayCanvas, {
      frame,
      profile: app.engine?.profile || null,
      dominantHand: app.engine?.dominantHand || 'Right',
      simMode: app.simMode,
      showAnchor: app.config.get('client.showHandLandmarks', true) && this.el['chk-anchor-overlay'].checked,
      showGuide: Boolean(app.engine?.calibrator?.active),
    });
  }

  openSettings() {
    this.settings.open();
    this.el['settings-backdrop'].hidden = false;
    this.el['settings-drawer'].hidden = false;
  }

  closeSettings() {
    this.settings.close();
    this.el['settings-backdrop'].hidden = true;
    this.el['settings-drawer'].hidden = true;
  }

  openSummary() {
    this.summary.open();
    this.el['summary-backdrop'].hidden = false;
  }

  closeSummary() {
    this.summary.close();
    this.el['summary-backdrop'].hidden = true;
  }
}
