/** 训练会话：模式、计时、计数与摘要（默认不录制视频）。 */
export const TRAINING_MODES = Object.freeze({
  MONITOR: 'MONITOR',
  DRIBBLE: 'DRIBBLE',
  SHOOTING: 'SHOOTING',
});

export const MODE_LABELS = Object.freeze({
  MONITOR: { zh: '动作监控', en: 'MONITOR' },
  DRIBBLE: { zh: '空气运球练习', en: 'DRIBBLE' },
  SHOOTING: { zh: '定点投篮练习', en: 'SHOOTING' },
});

import { summarizeShotForms } from './shotForm.js';

export class TrainingSession {
  constructor({ now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()), wallNow = () => Date.now() } = {}) {
    this.now = now;
    this.wallNow = wallNow;
    this.reset();
  }

  reset() {
    this.status = 'idle'; // idle | running | paused | ended
    this.mode = TRAINING_MODES.MONITOR;
    this.startedAtWall = null;
    this.endedAtWall = null;
    this._activeMs = 0;
    this._activeSince = null;
    this.dribbles = 0;
    this.shots = 0;
    this.shotForms = [];
    this._lastShotFormSlot = null;
    this.makes = 0;
    this.streak = 0;
    this.misses = 0;
    this.frames = 0;
    this.validFrames = 0;
    this.handFrames = 0;
    this.sessionId = null;
    this.simulated = false;
  }

  start(mode = TRAINING_MODES.DRIBBLE, { simulated = false } = {}) {
    if (this.status === 'running') return false;
    this.reset();
    this.mode = mode;
    this.simulated = Boolean(simulated);
    this.status = 'running';
    this.startedAtWall = this.wallNow();
    this._activeSince = this.now();
    this.sessionId = `sess-${this.startedAtWall}-${Math.floor(Math.random() * 1e6).toString(36)}`;
    return true;
  }

  pause() {
    if (this.status !== 'running') return false;
    this._activeMs += Math.max(0, this.now() - this._activeSince);
    this._activeSince = null;
    this.status = 'paused';
    return true;
  }

  resume() {
    if (this.status !== 'paused') return false;
    this._activeSince = this.now();
    this.status = 'running';
    return true;
  }

  end() {
    if (this.status === 'ended' || this.status === 'idle') return false;
    if (this.status === 'running' && this._activeSince !== null) {
      this._activeMs += Math.max(0, this.now() - this._activeSince);
    }
    this._activeSince = null;
    this.status = 'ended';
    this.endedAtWall = this.wallNow();
    return true;
  }

  get isRunning() {
    return this.status === 'running';
  }

  get isActive() {
    return this.status === 'running' || this.status === 'paused';
  }

  elapsedSec() {
    let ms = this._activeMs;
    if (this.status === 'running' && this._activeSince !== null) ms += Math.max(0, this.now() - this._activeSince);
    return Math.round(ms / 100) / 10;
  }

  recordDribble() {
    this.dribbles += 1;
  }

  recordShot(form = null) {
    this.shots += 1;
    // 每次出手占一个槽位（无 3D 时为 null），保证后续峰值更新能对上最近一次出手
    this._lastShotFormSlot = this.shotForms.length;
    this.shotForms.push(form && form.available ? form : null);
  }

  /** 出手后短窗口峰值评估完成：替换最近一次出手的动作分。 */
  updateLastShotForm(form) {
    if (!form || !form.available) return false;
    const slot = this._lastShotFormSlot;
    if (slot === null || slot === undefined || slot >= this.shotForms.length) return false;
    this.shotForms[slot] = form;
    return true;
  }

  shotFormStats() {
    return summarizeShotForms(this.shotForms);
  }

  recordScore() {
    this.makes += 1;
    this.streak += 1;
  }

  recordMiss() {
    this.misses += 1;
    this.streak = 0;
  }

  addFrame({ trackingValid = false, handValid = false } = {}) {
    this.frames += 1;
    if (trackingValid) this.validFrames += 1;
    if (handValid) this.handFrames += 1;
  }

  accuracy() {
    if (this.shots <= 0) return null;
    return Math.round((this.makes / this.shots) * 1000) / 1000;
  }

  trackingQuality() {
    if (this.frames <= 0) return 0;
    return Math.round((this.validFrames / this.frames) * 1000) / 1000;
  }

  liveStats() {
    return {
      status: this.status,
      streak: this.streak,
      mode: this.mode,
      duration_sec: this.elapsedSec(),
      dribbles: this.dribbles,
      shots: this.shots,
      makes: this.makes,
      misses: this.misses,
      accuracy: this.accuracy(),
      tracking_quality: this.trackingQuality(),
      form_score: this.shotFormStats()?.score ?? null,
    };
  }

  summary({ performance = {}, calibration = null, appVersion = '1.0.0' } = {}) {
    const startedIso = this.startedAtWall ? new Date(this.startedAtWall).toISOString() : null;
    const endedIso = this.endedAtWall ? new Date(this.endedAtWall).toISOString() : null;
    return {
      schema_version: '1.0',
      id: this.sessionId,
      app_version: appVersion,
      mode: this.mode,
      status: this.status,
      simulated: Boolean(this.simulated),
      started_at: startedIso,
      ended_at: endedIso,
      duration_sec: this.elapsedSec(),
      dribbles: this.dribbles,
      shots: this.shots,
      makes: this.makes,
      misses: this.misses,
      accuracy: this.accuracy(),
      tracking_quality: this.trackingQuality(),
      shot_form: this.shotFormStats(),
      frames: this.frames,
      valid_tracking_frames: this.validFrames,
      calibration: calibration
        ? {
            dominant_hand: calibration.dominant_hand,
            center_x: calibration.center_x,
            center_y: calibration.center_y,
            half_width: calibration.half_width,
            half_height: calibration.half_height,
            shoulder_width: calibration.shoulder_width,
          }
        : null,
      performance,
    };
  }
}
