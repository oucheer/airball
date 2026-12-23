/** 主工作台 UI：DOM 绑定与刷新（只呈现状态，不计算动作规则/物理）。 */
import { formatDuration } from '../core/clock.js';
import { drawOverlay } from './overlay.js';
import { ballMeta, modeText, reasonText, stateMeta } from './labels.js';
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
    this._calPromptKey = '';
    this._initElements();
    this.settings = new SettingsPanel(app);
    this.summary = new SummaryModal(app);
  }

  _initElements() {
    const ids = [
      'pill-vision', 'pill-vision-v', 'pill-camera', 'pill-camera-v', 'pill-tracking', 'pill-tracking-v', 'pill-state', 'pill-state-v', 'pill-sim',
      'chk-anchor-overlay', 'lbl-preview-fps', 'preview-wrap', 'preview-img', 'overlay-canvas', 'preview-placeholder', 'ph-title', 'ph-desc',
      'sim-watermark', 'preview-tag', 'm-person', 'm-pose-conf', 'm-hands', 'm-hand-conf', 'm-velocity', 'm-elbow',
      'calibration-bar', 'cal-status', 'cal-progress', 'cal-prompt',
      'stage-ball-state', 'lbl-render-fps', 'stage-wrap', 'stage-canvas', 'stage-state-text', 'stage-motion-text', 'stage-feedback', 'stage-hint',
      'stage-debug', 'dbg-pos', 'dbg-vel', 'dbg-trigger', 'dbg-anchor',
      'sel-camera', 'sel-resolution', 'sel-dominant', 'sel-mode', 'btn-camera', 'btn-calibrate', 'btn-train', 'btn-pause', 'btn-end', 'btn-reset',
      'chk-sim', 'chk-mirror', 'btn-settings', 'btn-summary', 'stats-mode', 'st-duration', 'st-dribbles', 'st-shots', 'st-makes', 'st-accuracy', 'st-quality',
      'dg-camfps', 'dg-infer', 'dg-hz', 'dg-preview', 'dg-render', 'dg-latency', 'error-banner', 'event-line',
      'settings-backdrop', 'settings-drawer', 'settings-body', 'btn-settings-close', 'btn-settings-apply', 'btn-settings-reset',
      'summary-backdrop', 'summary-body', 'summary-subtitle', 'btn-summary-close', 'btn-summary-save', 'btn-summary-refresh',
      'toast',
    ];
    for (const id of ids) this.el[id] = $(id);
    this.overlayCanvas = $('overlay-canvas');
    this.stageCanvas = $('stage-canvas');
  }

  bind() {
    const app = this.app;
    const e = this.el;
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
      }
    });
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
    const serverUp = Boolean(health) && socketStatus !== 'disconnected' && socketStatus !== 'reconnecting' && socketStatus !== 'offline';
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
    else if (tracking.person && tracking.hand) this.setPill(e['pill-tracking'], e['pill-tracking-v'], 'ok', '人体 + 优势手');
    else if (tracking.person) this.setPill(e['pill-tracking'], e['pill-tracking-v'], 'warn', '人体已追踪 · 手部未检测');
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
      if (camera?.error) {
        e['ph-title'].textContent = '摄像头不可用';
        e['ph-desc'].textContent = `${camera.error.message || ''} ${camera.error.recovery_hint || ''}`.trim();
      } else {
        e['ph-title'].textContent = '摄像头未启动';
        e['ph-desc'].textContent = '选择设备后点击「启动摄像头」，画面将显示实时预览与人体/手部关键点叠加。';
      }
    }
    e['lbl-preview-fps'].textContent = `预览 ${previewFps ? previewFps.toFixed(0) : '--'} FPS`;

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

    // ---- 校准条 ----
    const calStatus = e['cal-status'];
    const calPrompt = e['cal-prompt'];
    const progress = e['cal-progress'];
    if (cal.active) {
      calStatus.textContent = `校准中 · ${cal.phase === 'verify_hand' ? '举手校验' : '站姿采样'} ${Math.round((cal.progress || 0) * 100)}%`;
      calStatus.className = 'cal-status warn';
      progress.style.width = `${Math.round((cal.progress || 0) * 100)}%`;
      calPrompt.textContent = cal.prompt || '请保持自然站立…';
      calPrompt.className = 'cal-prompt active';
    } else if (cal.phase === 'failed' && cal.failure) {
      calStatus.textContent = '校准失败';
      calStatus.className = 'cal-status err';
      progress.style.width = '0%';
      calPrompt.textContent = `${cal.failure.message || '校准失败'}（${reasonText(cal.failure.reason)}）`;
      calPrompt.className = 'cal-prompt error';
    } else if (snap.calibrated && snap.profile) {
      calStatus.textContent = '已校准';
      calStatus.className = 'cal-status ok';
      progress.style.width = '100%';
      calPrompt.textContent = `优势手：${snap.profile.dominant_hand === 'Left' ? '左手' : '右手'} · 肩宽 ${Number(snap.profile.shoulder_width).toFixed(2)} · 有效半宽 ${Number(snap.profile.half_width).toFixed(2)} · 校准于 ${new Date(snap.profile.calibrated_at || Date.now()).toLocaleTimeString('zh-CN', { hour12: false })}`;
      calPrompt.className = 'cal-prompt';
    } else {
      calStatus.textContent = '未校准';
      calStatus.className = 'cal-status';
      progress.style.width = '0%';
      calPrompt.textContent = '请先完成站位校准：自然站立采样 → 举起优势手校验左右映射。';
      calPrompt.className = 'cal-prompt';
    }

    // ---- 3D 舞台文字 ----
    const bm = ballMeta(ball.state);
    e['stage-ball-state'].textContent = bm.zh;
    e['stage-ball-state'].dataset.tone = bm.tone;
    e['stage-state-text'].textContent = `${bm.zh} · ${ball.state || '--'}`;
    e['stage-motion-text'].textContent = `${meta.zh} · ${snap.state || '--'}`;
    e['lbl-render-fps'].textContent = `渲染 ${renderFps ? renderFps.toFixed(0) : '--'} FPS`;

    let hint = '';
    if (simMode) hint = '模拟数据模式：周期自动演示 举手校验 → 运球 ×2 → 投篮。所有数据均标记为模拟数据。';
    else if (!snap.calibrated) hint = '请先点击「站位校准」完成自然站立采样与优势手举手校验。';
    else if (snap.paused) hint = '训练已暂停：点击「继续」恢复；可点击「结束训练」查看摘要。';
    else if (snap.state === 'READY') hint = '已就绪：选择练习模式后点击「开始训练」，篮球将附着到优势手锚点（虚拟持球）。';
    else if (snap.state === 'BALL_ATTACHED') hint = snap.trainingMode === 'SHOOTING' ? '虚拟持球中：向下挥臂做空气运球，或向上抬臂伸肘做投篮（手部靠近中线更易命中）。' : '虚拟持球中：向下挥臂触发空气运球，球会下落反弹并在回到手部区域时重新接住。';
    else if (snap.state === 'DRIBBLING') hint = '球正在物理下落 / 反弹，手保持低位等待球回到接球区域。';
    else if (snap.state === 'BALL_IN_FLIGHT') hint = '球已进入物理飞行，命中由篮筐碰撞与得分 Trigger 判定。';
    else if (snap.state === 'SCORED') hint = '命中！球将在重置延迟后回到手中。';
    else if (snap.state === 'MISSED') hint = '未命中，球将在重置延迟后回到手中。';
    else if (snap.state === 'TRACKING_LOST') hint = '追踪丢失：动作触发已暂停，请让手部回到画面中，恢复后将自动继续。';
    else if (snap.state === 'CALIBRATING') hint = '校准中：请按左侧提示自然站立并举起优势手。';
    else if (snap.state === 'NO_PERSON') hint = '未检测到人体：请站到画面中央，确保上半身与手臂完整入镜。';
    e['stage-hint'].textContent = hint;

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
    e['stats-mode'].textContent = `${modeText(snap.trainingMode)}${training.status === 'paused' ? ' · 已暂停' : ''}${simMode ? ' · 模拟数据' : ''}`;
    e['st-duration'].textContent = formatDuration(training.duration_sec || 0);
    e['st-dribbles'].textContent = String(training.dribbles ?? 0);
    e['st-shots'].textContent = String(training.shots ?? 0);
    e['st-makes'].textContent = String(training.makes ?? 0);
    e['st-makes'].className = `v mono ${(training.makes ?? 0) > 0 ? 'good' : ''}`;
    e['st-accuracy'].textContent = training.accuracy === null || training.accuracy === undefined ? '--' : `${Math.round(training.accuracy * 100)}%`;
    e['st-accuracy'].className = `v mono ${training.accuracy >= 0.5 ? 'good' : (training.accuracy > 0 ? 'accent' : '')}`;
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
    const running = training.status === 'running';
    const paused = snap.paused || training.status === 'paused';
    e['btn-camera'].textContent = camConnected ? '停止摄像头' : '启动摄像头';
    e['btn-camera'].disabled = Boolean(this.app.cameraBusy) || simMode;
    e['sel-camera'].disabled = camConnected || simMode;
    e['sel-resolution'].disabled = camConnected || simMode;
    e['chk-mirror'].disabled = simMode;

    e['btn-calibrate'].textContent = cal.active ? '取消校准' : '站位校准';
    e['btn-calibrate'].disabled = simMode ? false : (!camConnected && !simMode);
    e['btn-calibrate'].disabled = !snap.state || snap.state === 'NO_CAMERA' || trainingActive || (simMode && false);
    e['sel-dominant'].disabled = trainingActive || Boolean(cal.active);
    e['sel-mode'].disabled = trainingActive;
    e['sel-mode'].value = snap.trainingMode || e['sel-mode'].value;
    e['sel-dominant'].value = snap.dominantHand || 'Right';

    const mode = snap.trainingMode || 'MONITOR';
    e['btn-train'].disabled = !(snap.state === 'READY' && mode !== 'MONITOR' && !trainingActive);
    e['btn-train'].textContent = trainingActive ? '训练进行中' : (mode === 'MONITOR' ? '开始训练（请选练习模式）' : '开始训练');
    e['btn-pause'].disabled = !trainingActive;
    e['btn-pause'].textContent = paused ? '继续' : '暂停';
    e['btn-end'].disabled = !trainingActive && snap.state !== 'PAUSED';
    e['btn-reset'].disabled = !(snap.state && ['BALL_ATTACHED', 'DRIBBLING', 'BALL_IN_FLIGHT', 'SCORED', 'MISSED'].includes(snap.state)) || paused;

    // ---- 错误条 ----
    const serverErr = camera?.error || health?.errors?.find((x) => x.error_code === 'MODEL_LOAD_FAILED') || health?.models?.error || null;
    const wsErr = socketStatus === 'reconnecting' ? { code: 'WS_CONNECTION_LOST', message: '关键点数据流已断开，正在自动重连…', hint: '动作触发已暂停；若持续失败请重启视觉服务。' } : null;
    const offlineErr = socketStatus === 'offline' || (socketStatus === 'disconnected' && view.everConnected === false) ? { code: 'VISION_SERVICE_OFFLINE', message: '视觉服务未连接', hint: '请运行 start_windows.bat，或查看 logs/vision-service.log。' } : null;
    this.setError(serverErr || wsErr || offlineErr);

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
      showGuide: Boolean(app.engine?.profile) || Boolean(app.engine?.calibrator?.active),
    });
  }

  openSettings() {
    this.settings.open();
    this.el['settings-backdrop'].hidden = false;
    this.el['settings-drawer'].hidden = false;
  }

  closeSettings() {
    this.el['settings-backdrop'].hidden = true;
    this.el['settings-drawer'].hidden = true;
  }

  openSummary() {
    this.summary.open();
    this.el['summary-backdrop'].hidden = false;
  }

  closeSummary() {
    this.el['summary-backdrop'].hidden = true;
  }
}
