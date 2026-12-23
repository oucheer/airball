/**
 * 站位/比例校准 + 优势手举手校验（SPEC §6）。
 * 流程：sampling（自然站立稳定采样）→ verify_hand（举起优势手校验左右映射）→ success / failed。
 */
import { clamp } from '../core/clock.js';
import { findHand, posePoint } from '../core/landmarks.js';

export const CALIBRATION_REASONS = Object.freeze({
  NO_PERSON: '未检测到人体，请站到画面中央',
  LOW_VISIBILITY: '肩/肘/腕/髋关键点置信度不足，请调整站位与光线',
  UNSTABLE_STANCE: '站姿波动过大，请保持自然站立不动',
  HAND_NOT_DETECTED: '未检测到优势手，请将手完整举入画面',
  HANDEDNESS_MISMATCH: '左右手校验不一致：检测到另一只手举起，请检查镜像设置或切换优势手',
  TIMEOUT: '校准超时，请重试',
});

const REQUIRED_VISIBILITY = [11, 12, 13, 14, 15, 16, 23, 24];
const MIN_SAMPLES = 5;

function mean(arr) {
  return arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length);
}

function std(arr) {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  return Math.sqrt(mean(arr.map((v) => (v - m) ** 2)));
}

/** 由稳定采样计算映射配置档案（导出以便单元测试）。 */
export function buildCalibrationProfile(samples, mappingConfig, dominantHand, image, calibratedAt) {
  const calCfg = mappingConfig?.calibration || {};
  const cx = mean(samples.map((s) => s.cx));
  const cy = mean(samples.map((s) => s.cy));
  const sw = mean(samples.map((s) => s.sw));
  const halfWidth = clamp(
    sw * Number(calCfg.half_width_shoulder_factor ?? 1.9),
    Number(calCfg.half_width_min ?? 0.25),
    Number(calCfg.half_width_max ?? 0.45),
  );
  const aspect = image && image.width && image.height ? image.width / image.height : 16 / 9;
  const halfHeight = clamp(
    halfWidth * aspect * Number(calCfg.half_height_ratio ?? 0.75),
    0.25,
    1.0,
  );
  return {
    schema_version: '1.0',
    dominant_hand: dominantHand,
    center_x: round5(cx),
    center_y: round5(cy + Number(calCfg.center_y_offset ?? 0.1)),
    half_width: round5(halfWidth),
    half_height: round5(halfHeight),
    shoulder_width: round5(sw),
    shoulder_y: round5(mean(samples.map((s) => s.shoulder_y))),
    image: image ? { width: image.width, height: image.height, mirrored: Boolean(image.mirrored) } : null,
    calibrated_at: calibratedAt || Date.now(),
    samples: samples.length,
  };
}

function round5(v) {
  return Math.round(v * 100000) / 100000;
}

export class Calibrator {
  constructor(motionConfig, mappingConfig) {
    this.motionCfg = motionConfig || {};
    this.mappingCfg = mappingConfig || {};
    this.active = false;
    this.phase = 'idle';
    this.startedAt = 0;
    this.samples = [];
    this.dominantHand = 'Right';
    this.holdMs = 0;
    this.mismatchMs = 0;
    this.lastUpdateAt = 0;
    this.sawDominantHand = false;
    this.sawOtherHandRaised = false;
    this.profileBase = null;
    this.result = null;
    this.failure = null;
  }

  start(now, dominantHand = 'Right') {
    this.active = true;
    this.phase = 'sampling';
    this.startedAt = now;
    this.lastUpdateAt = now;
    this.samples = [];
    this.dominantHand = dominantHand;
    this.holdMs = 0;
    this.mismatchMs = 0;
    this.sawDominantHand = false;
    this.sawOtherHandRaised = false;
    this.profileBase = null;
    this.result = null;
    this.failure = null;
  }

  cancel() {
    this.active = false;
    this.phase = 'idle';
    this.samples = [];
  }

  _fail(reason) {
    const code = reason === 'HANDEDNESS_MISMATCH' ? 'CALIBRATION_FAILED' : (reason === 'HAND_NOT_DETECTED' ? 'CALIBRATION_FAILED' : 'CALIBRATION_FAILED');
    this.active = false;
    this.phase = 'failed';
    this.failure = { error_code: code, reason, message: CALIBRATION_REASONS[reason] || '校准失败', recovery_hint: '请保持自然站立、主要关节完整入镜后重试。' };
    return this._snapshot('校准失败：' + this.failure.message, 0);
  }

  _snapshot(prompt, progress) {
    return {
      active: this.active,
      phase: this.phase,
      progress: clamp(progress, 0, 1),
      prompt,
      result: this.result,
      failure: this.failure,
    };
  }

  update(frame, now) {
    if (!this.active && this.phase !== 'failed' && this.phase !== 'success') {
      return this._snapshot('', 0);
    }
    if (!this.active) {
      return this._snapshot(this.phase === 'success' ? '校准完成' : (this.failure?.message || ''), 1);
    }
    const dt = Math.max(0, now - this.lastUpdateAt);
    this.lastUpdateAt = now;
    const calCfg = this.motionCfg.calibration || {};
    const trackingCfg = this.motionCfg.tracking || {};
    const timeoutMs = Number(calCfg.timeout_ms ?? 10000);
    if (now - this.startedAt > timeoutMs) {
      if (this.phase === 'verify_hand' && !this.sawDominantHand && !this.sawOtherHandRaised) {
        return this._fail('HAND_NOT_DETECTED');
      }
      return this._fail(this.phase === 'sampling' ? 'TIMEOUT' : (this.sawOtherHandRaised && !this.sawDominantHand ? 'HANDEDNESS_MISMATCH' : 'HAND_NOT_DETECTED'));
    }
    if (this.phase === 'sampling') return this._updateSampling(frame, now, calCfg, trackingCfg);
    if (this.phase === 'verify_hand') return this._updateVerify(frame, now, dt, calCfg, trackingCfg);
    return this._snapshot('', 0);
  }

  _updateSampling(frame, now, calCfg, trackingCfg) {
    const minVis = Number(calCfg.min_visibility ?? 0.65);
    const person = Boolean(frame?.tracking?.person_detected) && Array.isArray(frame?.pose_landmarks) && frame.pose_landmarks.length === 33;
    if (!person) {
      this.samples = [];
      return this._snapshot(CALIBRATION_REASONS.NO_PERSON, 0);
    }
    let visible = true;
    for (const idx of REQUIRED_VISIBILITY) {
      const p = posePoint(frame, idx);
      if (!p || Number(p.visibility ?? 0) < minVis) {
        visible = false;
        break;
      }
    }
    if (!visible) {
      this.samples = [];
      return this._snapshot(CALIBRATION_REASONS.LOW_VISIBILITY, 0);
    }
    const ls = posePoint(frame, 11);
    const rs = posePoint(frame, 12);
    const lh = posePoint(frame, 23);
    const rh = posePoint(frame, 24);
    const shoulderX = (ls.x + rs.x) / 2;
    const shoulderY = (ls.y + rs.y) / 2;
    const hipX = (lh.x + rh.x) / 2;
    const hipY = (lh.y + rh.y) / 2;
    const cx = (shoulderX + hipX) / 2;
    const cy = (shoulderY + hipY) / 2;
    const sw = Math.abs(rs.x - ls.x);
    this.samples.push({ t: now, cx, cy, sw, shoulder_y: shoulderY });
    const duration = Number(calCfg.stable_duration_ms ?? 1500);
    const keepMs = Math.max(duration * 1.3, duration + 300);
    while (this.samples.length && now - this.samples[0].t > keepMs) this.samples.shift();
    const span = this.samples.length >= 2 ? this.samples[this.samples.length - 1].t - this.samples[0].t : 0;
    const progress = clamp(span / duration, 0, 1);

    // 仅用最近 stable_duration_ms 窗口判断稳定性
    const recent = this.samples.filter((s) => now - s.t <= duration);
    if (recent.length >= MIN_SAMPLES && span >= duration * 0.95) {
      const swStd = std(recent.map((s) => s.sw));
      const cxStd = std(recent.map((s) => s.cx));
      const cyStd = std(recent.map((s) => s.cy));
      const maxSw = Number(calCfg.max_shoulder_std ?? 0.035);
      const maxC = Number(calCfg.max_center_std ?? 0.03);
      if (swStd <= maxSw && cxStd <= maxC && cyStd <= maxC) {
        this.profileBase = buildCalibrationProfile(recent, this.mappingCfg, this.dominantHand, frame.image, Date.now());
        this.phase = 'verify_hand';
        this.holdMs = 0;
        this.mismatchMs = 0;
        const handZh = this.dominantHand === 'Left' ? '左手' : '右手';
        return this._snapshot(`站姿采样完成，请举起${handZh}并保持`, 0);
      }
      // 波动过大：保留最近 300ms 样本重新累积
      const recentShort = this.samples.filter((s) => now - s.t <= 300);
      if (recentShort.length >= 2) {
        this.samples = recentShort;
        return this._snapshot(CALIBRATION_REASONS.UNSTABLE_STANCE, 0.1);
      }
    }
    return this._snapshot('请自然站立，保持肩部与髋部完整入镜并保持不动…', progress);
  }

  _updateVerify(frame, now, dt, calCfg, trackingCfg) {
    const handZh = this.dominantHand === 'Left' ? '左手' : '右手';
    const minHandConf = Number(trackingCfg.min_hand_confidence ?? 0.55);
    const holdTarget = Number(calCfg.raise_hand_hold_ms ?? 600);
    const domHand = findHand(frame, this.dominantHand);
    const otherHand = findHand(frame, this.dominantHand === 'Left' ? 'Right' : 'Left');
    const domShoulder = posePoint(frame, this.dominantHand === 'Left' ? 11 : 12);
    const otherShoulder = posePoint(frame, this.dominantHand === 'Left' ? 12 : 11);

    const domRaised = Boolean(
      domHand && Number(domHand.confidence ?? 0) >= minHandConf && domShoulder &&
      domHand.palm_center && domHand.palm_center.y < domShoulder.y - 0.05,
    );
    const otherRaised = Boolean(
      otherHand && Number(otherHand.confidence ?? 0) >= minHandConf && otherShoulder &&
      otherHand.palm_center && otherHand.palm_center.y < otherShoulder.y - 0.05,
    );
    if (domHand && Number(domHand.confidence ?? 0) >= minHandConf) this.sawDominantHand = true;
    if (otherRaised) this.sawOtherHandRaised = true;

    if (domRaised) {
      this.holdMs += dt;
      this.mismatchMs = 0;
      if (this.holdMs >= holdTarget) {
        const baseline = domHand.palm_center ? { x: domHand.palm_center.x, y: domHand.palm_center.y, z: domHand.palm_center.z ?? 0 } : null;
        this.result = {
          ...this.profileBase,
          dominant_hand: this.dominantHand,
          baseline_anchor: baseline,
          verified_at: Date.now(),
        };
        this.active = false;
        this.phase = 'success';
        return this._snapshot('校准完成', 1);
      }
      return this._snapshot(`已识别${handZh}，请保持举起…`, this.holdMs / holdTarget);
    }

    // 未举起优势手：检测是否持续举起另一只手（左右映射不一致）
    if (otherRaised && !domRaised) {
      this.mismatchMs += dt;
      if (this.mismatchMs >= 1200) return this._fail('HANDEDNESS_MISMATCH');
      return this._snapshot(`检测到另一只手举起，请改为举起${handZh}（校验左右手映射）`, this.holdMs / holdTarget);
    }
    this.mismatchMs = 0;
    this.holdMs = Math.max(0, this.holdMs - dt * 0.5);
    if (!domHand) {
      return this._snapshot(`站姿采样完成，请举起${handZh}并保持（手部未检测到）`, 0);
    }
    return this._snapshot(`请将${handZh}举过肩膀并保持`, this.holdMs / holdTarget);
  }
}
