/**
 * InteractionEngine：视觉帧 → 校准/动作检测/状态机/篮球控制器的核心编排。
 * 不依赖 DOM，可在 Node 中直接测试；桌面 UI（main.js）只负责把事件渲染出来。
 */
import { Calibrator } from '../calibration/calibrator.js';
import { ActionDetector } from '../motion/actionDetector.js';
import { MotionStateMachine, STATES } from '../motion/stateMachine.js';
import { BasketballController } from '../basketball/basketballController.js';
import { clampAnchorY, mapHandToStage } from '../mapping/coordinateMapper.js';
import { mapReleaseVelocity } from '../mapping/shotVector.js';
import { evaluateShotForm, evaluateShotMetrics } from '../training/shotForm.js';
import { handFeature, personDetected as framePersonDetected } from './landmarks.js';
import { TRAINING_MODES, TrainingSession } from '../training/trainingSession.js';
import { clamp } from './clock.js';

export class InteractionEngine {
  constructor({ config, physics, now = () => Date.now(), onEvent = null, profile = null } = {}) {
    this.config = config;
    this.now = now;
    this.onEvent = onEvent;
    this.dominantHand = 'Right';
    this.profile = profile || null;
    this.simulated = false;
    this.frameCount = 0;
    this.tracking = { person: false, poseConfidence: 0, hand: false, handSource: 'none', handConfidence: 0, valid: false, handValid: false };
    this.trackingLostSince = null;
    this.anchorStage = { x: 0, y: Number(config.mapping.interaction_plane.offset_y ?? 1.15), z: 0 };
    this.anchorValid = false;
    this.calibration = { active: false, phase: 'idle', progress: 0, prompt: '', result: null, failure: null };
    this.lastAction = null;
    this._pendingLatency = null;
    this._formCapture = null; // 出手后短窗口内的 3D 峰值采集（见 _updateFormCapture）
    this._calibrating = false;
    this._lastFrameAt = 0;

    this.machine = new MotionStateMachine(config.motion, { onChange: (e) => this._emit('STATE_CHANGE', e) });
    if (this.profile) this.machine.calibrated = true;
    this.detector = new ActionDetector(config.motion);
    this.calibrator = new Calibrator(config.motion, config.mapping);
    this.pauseAt = null;
    this.pausedMs = 0;
    this.controller = new BasketballController({
      config: config.basketball,
      physics,
      now: () => (this.pauseAt ?? this.now()) - this.pausedMs,
      onEvent: (e) => this._onControllerEvent(e),
    });
    this.training = new TrainingSession({ now: () => this.now(), wallNow: () => Date.now() });
    this.trainingMode = TRAINING_MODES.MONITOR;
  }

  _emit(type, payload) {
    if (this.onEvent) {
      try {
        this.onEvent(type, payload);
      } catch (err) {
        console.error('[engine] event handler error', err);
      }
    }
  }

  // ---------- 配置与外部控制 ----------
  applyConfig(config) {
    this.config = config;
    this.machine.cfg = config.motion;
    this.detector.cfg = config.motion;
    this.calibrator.motionCfg = config.motion;
    this.calibrator.mappingCfg = config.mapping;
    this.controller.cfg = config.basketball;
    this.controller.scoreJudge.cfg = config.basketball.hoop;
    if (this.controller.physics) this.controller.physics.cfg = config.basketball;
  }

  setProfile(profile) {
    this.profile = profile || null;
    this.machine.calibrated = Boolean(profile);
    if (profile?.dominant_hand) this.dominantHand = profile.dominant_hand;
  }

  setDominantHand(hand) {
    if (hand !== 'Left' && hand !== 'Right') return false;
    this.dominantHand = hand;
    if (this.profile) this.profile = { ...this.profile, dominant_hand: hand };
    this.detector.reset();
    this._emit('DOMINANT_HAND', { hand });
    return true;
  }

  setTrainingMode(mode) {
    if (!Object.values(TRAINING_MODES).includes(mode)) return false;
    if (this.training.isActive) return false;
    this.trainingMode = mode;
    return true;
  }

  onCameraStarted(now) {
    if (this.machine.state === STATES.NO_CAMERA || this.machine.state === STATES.ERROR) {
      this.machine.cameraStarted(now);
    }
  }

  onCameraStopped(now, reason = 'camera_stopped') {
    this._cancelCalibration(now);
    this.pauseAt = null;
    if (this.training.isActive) {
      this.training.end();
      this._emit('TRAINING_ENDED', { summary: this.training.liveStats(), reason });
    }
    this.detector.reset();
    this.machine.cameraStopped(now);
    this.trackingLostSince = null;
    this.anchorValid = false;
    this.controller.autoReattach = false;
    this.controller.resetTo(this.anchorStage);
    this._emit('CAMERA_STOPPED', { reason });
  }

  // ---------- 校准 ----------
  startCalibration(now) {
    if (![STATES.TRACKING, STATES.READY, STATES.NO_PERSON, STATES.TRACKING_LOST].includes(this.machine.state)) return false;
    if (this.training.isActive) return false;
    if (!this.machine.requestCalibration(now)) return false;
    this._calibrating = true;
    this.calibrator.start(now, this.dominantHand);
    this.calibration = { active: true, phase: 'sampling', progress: 0, prompt: '请自然站立…', result: null, failure: null };
    this._emit('CALIBRATION_STARTED', { dominant_hand: this.dominantHand });
    return true;
  }

  cancelCalibration(now) {
    this._cancelCalibration(now);
  }

  _cancelCalibration(now) {
    if (!this._calibrating) return;
    this._calibrating = false;
    this.calibrator.cancel();
    this.calibration = { active: false, phase: 'idle', progress: 0, prompt: '', result: null, failure: null };
    this.machine.calibrationCancelled(now);
  }

  // ---------- 训练 ----------
  startTraining(now, mode = this.trainingMode) {
    if (this.training.isActive) return false;
    if (mode === TRAINING_MODES.MONITOR) return false;
    if (this.machine.state !== STATES.READY) return false;
    this.trainingMode = mode;
    this.detector.reset();
    const ok = this.machine.startTraining(now, { mode });
    if (!ok) return false;
    this.training.start(mode, { simulated: this.simulated });
    this.controller.autoReattach = true;
    this.controller.resetTo(this.anchorStage);
    this._emit('TRAINING_STARTED', { mode, simulated: this.simulated });
    return true;
  }

  pauseResume(now) {
    if (this.machine.state === STATES.PAUSED) {
      const ok = this.machine.resume(now);
      if (!ok) return false;
      this.pausedMs += now - this.pauseAt;
      this.pauseAt = null;
      this.detector.reset();
      if (this.training.status === 'paused') this.training.resume();
      this.controller.autoReattach = true;
      this._emit('TRAINING_RESUMED', { state: this.machine.state });
      return true;
    }
    if (!this.training.isRunning) return false;
    if (!this.machine.pause(now)) return false;
    this.training.pause();
    this.pauseAt = now;
    this.controller.autoReattach = false;
    this._emit('TRAINING_PAUSED', { state: this.machine.previousState });
    return true;
  }

  endTraining(now, reason = 'user_ended') {
    this.pauseAt = null;
    if (!this.training.isActive && this.machine.state === STATES.READY) return null;
    if (this.training.isActive) this.training.end();
    this.controller.autoReattach = false;
    this.machine.endTraining(now);
    this.controller.resetTo(this.anchorStage);
    this.detector.reset();
    this._pendingLatency = null;
    this._formCapture = null;
    const stats = this.training.liveStats();
    this._emit('TRAINING_ENDED', { summary: stats, reason });
    return stats;
  }

  resetBall(now) {
    if (!this.machine.isBallState() && this.machine.state !== STATES.TRACKING_LOST) return false;
    if (this.machine.state === STATES.PAUSED) return false;
    this.machine.manualReset(now, { reason: 'user_reset' });
    this.controller.resetTo(this.anchorStage);
    this.detector.reset();
    this._pendingLatency = null;
    this._formCapture = null;
    return true;
  }

  // ---------- 帧处理 ----------
  processFrame(frame, now) {
    if (this.machine.isPaused()) return this.snapshot(now);
    this.frameCount += 1;
    this._lastFrameAt = now;
    this.simulated = Boolean(frame?.simulated);
    const motionCfg = this.config.motion;
    const trackingCfg = motionCfg.tracking || {};
    const minPose = Number(trackingCfg.min_pose_confidence ?? 0.55);
    const minHand = Number(trackingCfg.min_hand_confidence ?? 0.55);
    const minAction = Number(trackingCfg.min_action_confidence ?? 0.55);
    const allowFallback = Boolean(trackingCfg.allow_pose_fallback_actions);

    const person = framePersonDetected(frame);
    const poseConfidence = Number(frame?.tracking?.pose_confidence ?? 0);
    const personOk = person && poseConfidence >= minPose;
    const hf = handFeature(frame, this.dominantHand);
    const handSource = hf?.source || 'none';
    const handConfidence = Number(hf?.confidence ?? 0);
    const isHand = handSource === 'hand';
    const handOk = Boolean(hf && isHand && handConfidence >= minHand);
    const anchorOk = Boolean(hf && hf.anchor && (isHand ? handConfidence >= minHand : (allowFallback && handConfidence >= minAction)));
    const trackingOk = this.training.isActive || this.machine.isBallState()
      ? personOk && anchorOk
      : personOk;
    this.tracking = {
      person: personOk,
      poseConfidence,
      hand: handOk,
      handSource,
      handConfidence,
      valid: trackingOk,
      handValid: handOk,
    };

    // 追踪状态与丢失超时
    if (trackingOk) {
      if (this.trackingLostSince !== null) {
        this.trackingLostSince = null;
        if (this.machine.state === STATES.TRACKING_LOST || this.machine.trackingLost) {
          this.machine.trackingRecovered(now, { calibrated: Boolean(this.profile), trainingActive: this.training.isActive });
          if (this.machine.state === STATES.BALL_ATTACHED) this.controller.attachTo(this.anchorStage, 'tracking_recovered');
          this._emit('TRACKING_RECOVERED', {});
        }
      }
      if (this.machine.state === STATES.NO_PERSON || this.machine.state === STATES.TRACKING) {
        this.machine.personDetected(now);
        if (this.machine.state === STATES.TRACKING && this.profile && !this.training.isActive && !this._calibrating) {
          this.machine.transition(STATES.READY, 'calibration_profile_loaded', {}, now);
        }
      }
    } else {
      if (this.trackingLostSince === null) this.trackingLostSince = now;
      if (this.machine.state === STATES.TRACKING && !personOk) this.machine.personLost(now);
      if (this.machine.state === STATES.NO_PERSON && personOk) this.machine.personDetected(now);
      const lostTimeout = Number(trackingCfg.lost_timeout_ms ?? 900);
      if (now - this.trackingLostSince >= lostTimeout && !(this.machine.trackingLost && this.machine.state === STATES.BALL_IN_FLIGHT)) {
        if (this.machine.state === STATES.TRACKING_LOST) {
          // 已处于丢失状态：若手部恢复但人物仍在，交给恢复分支
        } else if ([STATES.READY, STATES.BALL_ATTACHED, STATES.DRIBBLING, STATES.SCORED, STATES.MISSED, STATES.CALIBRATING, STATES.BALL_IN_FLIGHT].includes(this.machine.state)) {
          const reason = personOk ? 'hand_lost' : 'pose_lost';
          this.machine.trackingLostEvent(now, { reason, timeout_ms: lostTimeout });
          this._emit('TRACKING_LOST', { reason });
          if (this.machine.state === STATES.TRACKING_LOST) this.anchorValid = false;
        }
      }
    }

    // 校准流程
    if (this._calibrating) {
      const res = this.calibrator.update(frame, now);
      this.calibration = {
        active: res.active,
        phase: res.phase,
        progress: res.progress,
        prompt: res.prompt,
        result: res.result,
        failure: res.failure,
      };
      if (res.phase === 'success' && res.result) {
        this._calibrating = false;
        this.profile = res.result;
        this.dominantHand = res.result.dominant_hand || this.dominantHand;
        this.machine.calibrationSucceeded(now);
        this._emit('CALIBRATION_SUCCESS', { profile: this.profile });
      } else if (res.phase === 'failed') {
        this._calibrating = false;
        this.machine.calibrationFailed(res.failure?.reason || 'TIMEOUT', now);
        this._emit('CALIBRATION_FAILED', res.failure || { reason: 'TIMEOUT' });
      }
    }

    // 手部锚点映射
    if (hf?.anchor && this.profile && anchorOk) {
      const stage = mapHandToStage(hf.anchor, this.profile, this.config.mapping);
      if (stage) {
        this.anchorStage = clampAnchorY(stage, this.controller.radius + 0.18);
        this.anchorValid = true;
      }
    } else if (!anchorOk || !this.profile) {
      this.anchorValid = false;
    }

    // 动作检测（仅训练进行中且处于虚拟持球状态）
    if (this.training.isRunning && this.machine.state === STATES.BALL_ATTACHED && !this.machine.trackingLost) {
      const evt = this.detector.process(frame, { dominant: this.dominantHand, state: STATES.BALL_ATTACHED, now });
      if (evt) this._handleAction(evt, now, hf);
    } else {
      this.detector.process(frame, { dominant: this.dominantHand, state: this.machine.state, now });
    }

    // 出手后短窗口内采集 3D 指标峰值（出手点最高、肘部最伸展），窗口结束后定分
    this._updateFormCapture(hf, now);

    // 训练追踪质量
    if (this.training.isActive) {
      this.training.addFrame({ trackingValid: personOk && handOk, handValid: handOk });
    }

    return this.snapshot(now);
  }

  _handleAction(evt, now, hf) {
    if (evt.type === 'DRIBBLE') {
      if (!this.training.isRunning) return;
      const started = this.machine.dribbleStarted(now, { confidence: evt.confidence, source: evt.source, features: evt.features });
      if (!started) return;
      this._pendingLatency = { actionAt: now, type: 'DRIBBLE' };
      this.controller.beginDribble(hf?.palm_velocity_2d || hf?.wrist_velocity_2d || [0, 0], this.anchorStage);
      this.training.recordDribble();
      this.lastAction = evt;
      this._emit('ACTION', { ...evt, latencyAt: now });
      return;
    }
    if (evt.type === 'SHOT') {
      if (!this.training.isRunning || this.trainingMode !== TRAINING_MODES.SHOOTING) return;
      const started = this.machine.shotReleased(now, { confidence: evt.confidence, source: evt.source, features: evt.features });
      if (!started) return;
      const velocity = mapReleaseVelocity(evt.features, this.config.basketball.shot);
      const shotForm = evaluateShotForm(evt.features);
      this._pendingLatency = { actionAt: now, type: 'SHOT' };
      this.controller.release(velocity);
      this.training.recordShot(shotForm);
      this.lastAction = { ...evt, releaseVelocity: velocity, shotForm };
      this._emit('ACTION', { ...evt, releaseVelocity: velocity, shotForm, latencyAt: now });
      const f3 = evt.features || {};
      const has3d = f3.world_available === true && Array.isArray(f3.wrist_world);
      this._formCapture = {
        startAt: now,
        peak: has3d
          ? {
              h: Number(f3.wrist_height_m) || 0,
              e: Number(f3.elbow_angle_3d_deg) || 0,
              x: Number(f3.arm_extension) || 0,
            }
          : null,
      };
    }
  }

  /**
   * 出手后 FORM_CAPTURE_MS 毫秒内跟踪手腕最高点与最大肘角/伸展度：
   * 2D 检测在手臂上升初期就会触发，此时 3D 姿态尚未到出手顶点，直接用触发帧会低估动作质量。
   */
  _updateFormCapture(hf, now) {
    const cap = this._formCapture;
    if (!cap) return;
    const has3d = Boolean(hf && hf.world_available !== false && Array.isArray(hf.wrist_world));
    if (has3d) {
      const h = Number(hf.wrist_height_m) || 0;
      const e = Number(hf.elbow_angle_3d_deg) || 0;
      const x = Number(hf.arm_extension) || 0;
      if (!cap.peak) cap.peak = { h, e, x };
      else {
        cap.peak.h = Math.max(cap.peak.h, h);
        cap.peak.e = Math.max(cap.peak.e, e);
        cap.peak.x = Math.max(cap.peak.x, x);
      }
    }
    const captureMs = Number(this.config.motion?.actions?.shot?.form_capture_ms ?? 320);
    if (now - cap.startAt < captureMs) return;
    this._formCapture = null;
    if (!cap.peak) return;
    const form = evaluateShotMetrics({
      wrist_height_m: cap.peak.h,
      elbow_angle_3d_deg: cap.peak.e,
      arm_extension: cap.peak.x,
    });
    this.training.updateLastShotForm(form);
    if (this.lastAction && this.lastAction.type === 'SHOT') {
      this.lastAction = { ...this.lastAction, shotForm: form };
    }
    this._emit('SHOT_FORM', { form });
  }

  _onControllerEvent(evt) {
    const now = this.now();
    if (evt.type === 'ATTACHED') {
      const reason = evt.detail?.reason;
      if (reason === 'reacquired') {
        this.machine.ballReattached(now, { reason });
        this._emit('BALL_REATTACHED', evt.detail);
      } else if (reason === 'dribble_timeout') {
        this.machine.dribbleTimedOut(now, { reason });
        this._emit('DRIBBLE_TIMEOUT', evt.detail);
      } else if (reason === 'reset_after_result') {
        this.machine.ballReset(now, { reason });
        this._emit('BALL_RESET', evt.detail);
      }
      return;
    }
    if (evt.type === 'SCORED') {
      this.machine.ballScored(now, evt.detail);
      if (this.training.isActive) this.training.recordScore();
      this._emit('SCORED', evt.detail);
      return;
    }
    if (evt.type === 'MISSED') {
      this.machine.ballMissed(now, evt.detail);
      if (this.training.isActive) this.training.recordMiss();
      this._emit('MISSED', evt.detail);
      return;
    }
    if (evt.type === 'DRIBBLE_START' || evt.type === 'SHOT_RELEASE') {
      this._emit('BALL_EVENT', evt);
    }
  }

  /** 每帧物理/渲染更新（App 的 rAF 调用）。 */
  updatePhysics(dt, now) {
    const paused = this.machine.isPaused();
    if (paused) return this.controller.getRenderState();
    const ballAnchorValid = Boolean(
      this.anchorValid && this.machine.trainingActive && !paused && !this.machine.trackingLost && this.profile,
    );
    const autoReattach = Boolean(
      this.training.isRunning && !paused && !this.machine.trackingLost && this.machine.calibrated,
    );
    this.controller.update(clamp(Number(dt) || 0, 0, 0.1), {
      anchor: this.anchorStage,
      anchorValid: ballAnchorValid,
      autoReattach,
    });
    return this.controller.getRenderState();
  }

  snapshot(now) {
    return {
      state: this.machine.state,
      previousState: this.machine.previousState,
      calibrated: Boolean(this.profile),
      profile: this.profile,
      dominantHand: this.dominantHand,
      tracking: { ...this.tracking },
      trackingLost: this.machine.trackingLost,
      calibration: { ...this.calibration },
      anchorStage: { ...this.anchorStage },
      anchorValid: this.anchorValid,
      training: this.training.liveStats(),
      trainingMode: this.trainingMode,
      ball: this.controller.getDebugState(),
      simulated: this.simulated,
      paused: this.machine.isPaused(),
      timestamp: now,
    };
  }
}
