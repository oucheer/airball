/**
 * 动作/交互状态机（SPEC §7.2）。状态转换集中管理，记录原因、时间与上下文。
 * UI 按钮只能调用高层方法，不能直接改写内部状态。
 */
export const STATES = Object.freeze({
  NO_CAMERA: 'NO_CAMERA',
  NO_PERSON: 'NO_PERSON',
  TRACKING: 'TRACKING',
  CALIBRATING: 'CALIBRATING',
  READY: 'READY',
  BALL_ATTACHED: 'BALL_ATTACHED',
  DRIBBLING: 'DRIBBLING',
  BALL_IN_FLIGHT: 'BALL_IN_FLIGHT',
  SCORED: 'SCORED',
  MISSED: 'MISSED',
  TRACKING_LOST: 'TRACKING_LOST',
  PAUSED: 'PAUSED',
  ERROR: 'ERROR',
});

export const STATE_LABELS = Object.freeze({
  NO_CAMERA: { zh: '未启动摄像头', en: 'NO CAMERA' },
  NO_PERSON: { zh: '未检测到人体', en: 'NO PERSON' },
  TRACKING: { zh: '人体追踪中', en: 'TRACKING' },
  CALIBRATING: { zh: '校准中', en: 'CALIBRATING' },
  READY: { zh: '就绪', en: 'READY' },
  BALL_ATTACHED: { zh: '虚拟持球', en: 'BALL ATTACHED' },
  DRIBBLING: { zh: '空气运球', en: 'DRIBBLING' },
  BALL_IN_FLIGHT: { zh: '投篮飞行', en: 'BALL IN FLIGHT' },
  SCORED: { zh: '命中', en: 'SCORED' },
  MISSED: { zh: '未命中', en: 'MISSED' },
  TRACKING_LOST: { zh: '追踪丢失', en: 'TRACKING LOST' },
  PAUSED: { zh: '已暂停', en: 'PAUSED' },
  ERROR: { zh: '错误', en: 'ERROR' },
});

const TRANSITIONS = Object.freeze({
  NO_CAMERA: ['NO_PERSON', 'TRACKING', 'READY', 'CALIBRATING', 'ERROR'],
  NO_PERSON: ['TRACKING', 'CALIBRATING', 'READY', 'NO_CAMERA', 'ERROR'],
  TRACKING: ['CALIBRATING', 'READY', 'NO_PERSON', 'TRACKING_LOST', 'PAUSED', 'NO_CAMERA', 'ERROR'],
  CALIBRATING: ['READY', 'TRACKING', 'NO_PERSON', 'TRACKING_LOST', 'PAUSED', 'NO_CAMERA', 'ERROR'],
  READY: ['BALL_ATTACHED', 'CALIBRATING', 'TRACKING', 'TRACKING_LOST', 'NO_PERSON', 'PAUSED', 'NO_CAMERA', 'ERROR'],
  BALL_ATTACHED: ['DRIBBLING', 'BALL_IN_FLIGHT', 'TRACKING_LOST', 'READY', 'TRACKING', 'PAUSED', 'NO_CAMERA', 'ERROR'],
  DRIBBLING: ['BALL_ATTACHED', 'TRACKING_LOST', 'READY', 'PAUSED', 'NO_CAMERA', 'ERROR'],
  BALL_IN_FLIGHT: ['SCORED', 'MISSED', 'BALL_ATTACHED', 'TRACKING_LOST', 'READY', 'PAUSED', 'NO_CAMERA', 'ERROR'],
  SCORED: ['BALL_ATTACHED', 'READY', 'TRACKING_LOST', 'PAUSED', 'NO_CAMERA', 'ERROR'],
  MISSED: ['BALL_ATTACHED', 'READY', 'TRACKING_LOST', 'PAUSED', 'NO_CAMERA', 'ERROR'],
  TRACKING_LOST: ['READY', 'TRACKING', 'BALL_ATTACHED', 'CALIBRATING', 'PAUSED', 'NO_PERSON', 'NO_CAMERA', 'ERROR'],
  PAUSED: ['READY', 'TRACKING', 'BALL_ATTACHED', 'DRIBBLING', 'BALL_IN_FLIGHT', 'SCORED', 'MISSED', 'TRACKING_LOST', 'CALIBRATING', 'NO_PERSON', 'NO_CAMERA', 'ERROR'],
  ERROR: ['NO_CAMERA', 'NO_PERSON', 'TRACKING', 'READY', 'CALIBRATING'],
});

const ACTIVE_TRAINING_STATES = new Set([
  STATES.BALL_ATTACHED,
  STATES.DRIBBLING,
  STATES.BALL_IN_FLIGHT,
  STATES.SCORED,
  STATES.MISSED,
]);

const BALL_STATES = new Set([
  STATES.BALL_ATTACHED,
  STATES.DRIBBLING,
  STATES.BALL_IN_FLIGHT,
  STATES.SCORED,
  STATES.MISSED,
]);

export class MotionStateMachine {
  constructor(motionConfig = {}, { onChange = null } = {}) {
    this.cfg = motionConfig;
    this.onChange = onChange;
    this.state = STATES.NO_CAMERA;
    this.previousState = null;
    this.calibrated = false;
    this.trainingActive = false;
    this.trackingLost = false;
    this.pausedFrom = null;
    this.calibrationActive = false;
    this.history = [];
    this.lastChangeAt = 0;
  }

  canTransition(to) {
    return (TRANSITIONS[this.state] || []).includes(to);
  }

  transition(to, reason, detail = {}, now = Date.now()) {
    if (to === this.state) return false;
    if (!this.canTransition(to)) {
      this.history.push({ type: 'ILLEGAL_TRANSITION', from: this.state, to, reason, timestamp: now });
      if (this.history.length > 300) this.history.shift();
      return false;
    }
    const from = this.state;
    this.previousState = from;
    this.state = to;
    this.lastChangeAt = now;
    if (to === STATES.CALIBRATING) this.calibrationActive = true;
    else if (to !== STATES.PAUSED) this.calibrationActive = false;
    if (to === STATES.TRACKING_LOST) this.trackingLost = true;
    if (!ACTIVE_TRAINING_STATES.has(to) && to !== STATES.PAUSED) {
      if (to === STATES.READY || to === STATES.TRACKING || to === STATES.NO_PERSON || to === STATES.NO_CAMERA || to === STATES.ERROR) {
        this.trainingActive = false;
        this.pausedFrom = null;
      }
    }
    const event = { type: 'STATE_CHANGE', from, to, reason, detail, timestamp: now };
    this.history.push(event);
    if (this.history.length > 300) this.history.shift();
    if (this.onChange) this.onChange(event);
    return true;
  }

  // ---------- 摄像头/人体 ----------
  cameraStarted(now) {
    this.trackingLost = false;
    return this.transition(STATES.NO_PERSON, 'camera_ready', {}, now);
  }

  cameraStopped(now) {
    this.trainingActive = false;
    this.pausedFrom = null;
    this.trackingLost = false;
    return this.transition(STATES.NO_CAMERA, 'camera_stopped', {}, now);
  }

  personDetected(now) {
    if (this.state === STATES.NO_PERSON) {
      this.trackingLost = false;
      return this.transition(STATES.TRACKING, 'person_detected', {}, now);
    }
    if (this.state === STATES.TRACKING_LOST) {
      this.trackingLost = false;
      return this.transition(STATES.TRACKING, 'tracking_recovered', {}, now);
    }
    return false;
  }

  personLost(now) {
    if (this.state === STATES.TRACKING) return this.transition(STATES.NO_PERSON, 'person_lost', {}, now);
    if (this.state === STATES.CALIBRATING) return this.transition(STATES.NO_PERSON, 'person_lost_during_calibration', {}, now);
    return false;
  }

  // ---------- 校准 ----------
  requestCalibration(now) {
    if ([STATES.TRACKING, STATES.READY, STATES.NO_PERSON, STATES.TRACKING_LOST].includes(this.state)) {
      return this.transition(STATES.CALIBRATING, 'calibration_requested', {}, now);
    }
    return false;
  }

  calibrationSucceeded(now) {
    this.calibrated = true;
    return this.transition(STATES.READY, 'calibration_succeeded', {}, now);
  }

  calibrationFailed(reason, now) {
    const to = this.state === STATES.CALIBRATING ? STATES.TRACKING : this.state;
    if (this.state === STATES.CALIBRATING) {
      return this.transition(to, 'calibration_failed', { reason }, now);
    }
    return false;
  }

  calibrationCancelled(now) {
    if (this.state === STATES.CALIBRATING) return this.transition(STATES.TRACKING, 'calibration_cancelled', {}, now);
    return false;
  }

  // ---------- 训练 ----------
  startTraining(now, detail = {}) {
    if (this.state === STATES.READY) {
      const ok = this.transition(STATES.BALL_ATTACHED, 'training_started', detail, now);
      if (ok) this.trainingActive = true;
      return ok;
    }
    return false;
  }

  attachBall(now, detail = {}) {
    if (this.state === STATES.READY) return this.transition(STATES.BALL_ATTACHED, 'ball_attached', detail, now);
    return false;
  }

  endTraining(now) {
    if (![STATES.READY, STATES.BALL_ATTACHED, STATES.DRIBBLING, STATES.SCORED, STATES.MISSED, STATES.TRACKING_LOST, STATES.PAUSED, STATES.BALL_IN_FLIGHT, STATES.TRACKING].includes(this.state)) {
      return false;
    }
    const target = this.calibrated ? STATES.READY : (this.state === STATES.NO_PERSON ? STATES.NO_PERSON : STATES.TRACKING);
    const ok = this.transition(target, 'training_ended', {}, now);
    this.trainingActive = false;
    this.pausedFrom = null;
    return ok;
  }

  pause(now) {
    if (this.state === STATES.PAUSED || this.state === STATES.NO_CAMERA || this.state === STATES.ERROR) return false;
    this.pausedFrom = this.state;
    return this.transition(STATES.PAUSED, 'user_paused', { from: this.pausedFrom }, now);
  }

  resume(now) {
    if (this.state !== STATES.PAUSED) return false;
    const target = this.pausedFrom && (TRANSITIONS[STATES.PAUSED] || []).includes(this.pausedFrom)
      ? this.pausedFrom
      : (this.calibrated ? STATES.READY : STATES.TRACKING);
    const ok = this.transition(target, 'user_resumed', { to: target }, now);
    this.pausedFrom = null;
    return ok;
  }

  // ---------- 追踪丢失 ----------
  trackingLostEvent(now, detail = {}) {
    if (this.state === STATES.BALL_IN_FLIGHT || this.state === STATES.PAUSED) {
      // 球在飞行：物理继续，仅禁用动作输入
      this.trackingLost = true;
      this.history.push({ type: 'TRACKING_LOST_INPUT_DISABLED', from: this.state, to: this.state, reason: 'tracking_lost', detail, timestamp: now });
      return false;
    }
    if ([STATES.READY, STATES.BALL_ATTACHED, STATES.DRIBBLING, STATES.SCORED, STATES.MISSED, STATES.CALIBRATING].includes(this.state)) {
      return this.transition(STATES.TRACKING_LOST, 'tracking_lost', detail, now);
    }
    return false;
  }

  trackingRecovered(now, { calibrated = this.calibrated, trainingActive = this.trainingActive } = {}) {
    this.trackingLost = false;
    this.calibrated = calibrated;
    if (this.state === STATES.TRACKING_LOST) {
      const ok = this.transition(STATES.READY, 'tracking_recovered', {}, now);
      if (ok && trainingActive) {
        this.trainingActive = true;
        this.attachBall(now, { reason: 'training_resume_after_tracking' });
      }
      return ok;
    }
    return false;
  }

  // ---------- 篮球动作/物理结果 ----------
  dribbleStarted(now, detail = {}) {
    return this.transition(STATES.DRIBBLING, 'downward_gesture', detail, now);
  }

  ballReattached(now, detail = {}) {
    return this.transition(STATES.BALL_ATTACHED, 'ball_reacquired', detail, now);
  }

  dribbleTimedOut(now, detail = {}) {
    return this.transition(STATES.BALL_ATTACHED, 'dribble_timeout_reset', detail, now);
  }

  shotReleased(now, detail = {}) {
    return this.transition(STATES.BALL_IN_FLIGHT, 'shot_release', detail, now);
  }

  ballScored(now, detail = {}) {
    return this.transition(STATES.SCORED, 'score_trigger', detail, now);
  }

  ballMissed(now, detail = {}) {
    return this.transition(STATES.MISSED, 'miss', detail, now);
  }

  ballReset(now, detail = {}) {
    if (this.state === STATES.SCORED || this.state === STATES.MISSED) {
      if (this.trainingActive && !this.trackingLost && this.calibrated) {
        return this.transition(STATES.BALL_ATTACHED, 'ball_reset', detail, now);
      }
      if (this.trainingActive && this.trackingLost) {
        return this.transition(STATES.TRACKING_LOST, 'ball_reset_tracking_lost', detail, now);
      }
      return this.transition(this.calibrated ? STATES.READY : STATES.TRACKING, 'ball_reset_training_inactive', detail, now);
    }
    return false;
  }

  /** 用户手动重置篮球：从运球/飞行/结算状态回到虚拟持球（训练进行中）或 READY。 */
  manualReset(now, detail = {}) {
    if (!this.trainingActive) {
      if (this.state === STATES.READY) return false;
      if ([STATES.BALL_ATTACHED, STATES.DRIBBLING, STATES.BALL_IN_FLIGHT, STATES.SCORED, STATES.MISSED, STATES.TRACKING_LOST].includes(this.state)) {
        return this.transition(this.calibrated ? STATES.READY : STATES.TRACKING, 'manual_reset', detail, now);
      }
      return false;
    }
    if (this.state === STATES.BALL_ATTACHED) return false;
    if (this.state === STATES.PAUSED) return false;
    return this.transition(STATES.BALL_ATTACHED, 'manual_reset', detail, now);
  }

  error(detail = {}, now = Date.now()) {
    return this.transition(STATES.ERROR, 'error', detail, now);
  }

  recoverFromError(now) {
    if (this.state !== STATES.ERROR) return false;
    return this.transition(STATES.NO_PERSON, 'error_cleared', {}, now);
  }

  // ---------- 查询 ----------
  isInputEnabled() {
    return this.state === STATES.BALL_ATTACHED && !this.trackingLost && this.trainingActive;
  }

  isTrainingActive() {
    return this.trainingActive;
  }

  isBallState() {
    return BALL_STATES.has(this.state);
  }

  isPaused() {
    return this.state === STATES.PAUSED;
  }

  snapshot() {
    return {
      state: this.state,
      previousState: this.previousState,
      calibrated: this.calibrated,
      trainingActive: this.trainingActive,
      trackingLost: this.trackingLost,
      pausedFrom: this.pausedFrom,
    };
  }
}
