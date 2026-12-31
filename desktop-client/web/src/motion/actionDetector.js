/**
 * 空气运球 / 空气投篮动作检测（可配置规则 + 时间序列特征，SPEC §7.4 / §7.5 / §7.6）。
 *
 * 输入为视觉服务输出的 features.hands[dominant]（已平滑后的掌心锚点、手腕/掌心速度、肘角度）。
 * 本模块只产出动作事件，不直接修改篮球或物理状态。
 */
const MAX_HISTORY_MS = 800;

function round(v, d = 3) {
  const f = 10 ** d;
  return Math.round((Number(v) || 0) * f) / f;
}

export class ActionDetector {
  constructor(motionConfig) {
    this.cfg = motionConfig || {};
    this.reset();
  }

  reset() {
    this.samples = [];
    this.lastDribbleAt = -Infinity;
    this.lastShotAt = -Infinity;
    this.dribbleArmed = true;
    this.dribbleTriggerY = null;
  }

  resetDribbleArm() {
    this.dribbleArmed = true;
    this.dribbleTriggerY = null;
  }

  _window(now, ms) {
    return this.samples.filter((s) => now - s.t <= ms);
  }

  process(frame, { dominant = 'Right', state = 'BALL_ATTACHED', now = 0 } = {}) {
    const hf = frame?.features?.hands?.[dominant];
    if (!hf || !hf.anchor) {
      if (state !== 'BALL_ATTACHED') this.samples = [];
      return null;
    }
    const tracking = this.cfg.tracking || {};
    const poseConf = Number(frame?.tracking?.pose_confidence ?? 0);
    const handConf = Number(hf.confidence ?? 0);
    const isHand = hf.source === 'hand';
    const actionConf = Math.min(handConf, poseConf);

    const sample = {
      t: now,
      x: Number(hf.anchor.x),
      y: Number(hf.anchor.y),
      vyWrist: Number(hf.wrist_velocity_2d?.[1] ?? 0),
      vyPalm: Number(hf.palm_velocity_2d?.[1] ?? 0),
      vxPalm: Number(hf.palm_velocity_2d?.[0] ?? 0),
      elbow: Number(hf.elbow_angle_deg ?? 0),
      openScore: Number(hf.hand_open_score ?? 0),
      conf: actionConf,
      handConf,
      poseConf,
      source: hf.source || 'none',
      isHand,
      worldAvailable: Boolean(hf.wrist_world && Number.isFinite(Number(hf.wrist_height_m))),
      heightM: Number(hf.wrist_height_m ?? 0),
      elbow3d: Number(hf.elbow_angle_3d_deg ?? 0),
      extension: Number(hf.arm_extension ?? 0),
      wristWorld: Array.isArray(hf.wrist_world) ? [...hf.wrist_world] : null,
      anchor: { x: Number(hf.anchor.x), y: Number(hf.anchor.y), z: Number(hf.anchor.z ?? 0) },
      wristVelocity: [...(hf.wrist_velocity_2d || [0, 0])],
      palmVelocity: [...(hf.palm_velocity_2d || [0, 0])],
    };

    if (state !== 'BALL_ATTACHED') {
      // 非持球状态不保留动作历史，避免重新接球瞬间用陈旧样本误触发
      this.samples = [];
      if (state !== 'DRIBBLING') this.resetDribbleArm();
      return null;
    }

    this.samples.push(sample);
    while (this.samples.length && now - this.samples[0].t > MAX_HISTORY_MS) this.samples.shift();

    // 置信度与来源门控：低置信度或不可靠回退不触发动作
    if (!isHand && !tracking.allow_pose_fallback_actions) return null;
    if (isHand && handConf < Number(tracking.min_hand_confidence ?? 0.55)) return null;
    if (actionConf < Number(tracking.min_action_confidence ?? 0.55)) return null;
    if (this.samples.length < 2) return null;

    const shot = this._detectShot(sample, now);
    if (shot) return shot;
    return this._detectDribble(sample, now);
  }

  _detectDribble(sample, now) {
    const cfg = this.cfg.actions?.dribble || {};
    const cooldown = Number(cfg.cooldown_ms ?? 450);
    if (now - this.lastDribbleAt < cooldown) return null;

    if (!this.dribbleArmed) {
      const rearm = Number(cfg.rearm_upward_displacement ?? 0.03);
      if (this.dribbleTriggerY !== null && sample.y <= this.dribbleTriggerY - rearm) {
        this.dribbleArmed = true;
      } else {
        return null;
      }
    }

    const win = this._window(now, Number(cfg.window_ms ?? 400));
    if (win.length < 2) return null;

    // 窗口内最高点（y 最小）→ 当前点：向下位移
    let highest = win[0];
    for (const s of win) if (s.y < highest.y) highest = s;
    const displacement = sample.y - highest.y;
    if (displacement < Number(cfg.min_downward_displacement ?? 0.1)) return null;

    let maxDownSpeed = 0;
    for (const s of win) maxDownSpeed = Math.max(maxDownSpeed, s.vyPalm, s.vyWrist);
    const currentDown = Math.max(sample.vyPalm, sample.vyWrist);
    if (maxDownSpeed < Number(cfg.min_downward_speed ?? 0.65)) return null;
    // 触发时仍需处于向下运动（避免在已经回升后延迟触发）
    if (currentDown < Number(cfg.min_downward_speed ?? 0.65) * 0.35) return null;

    this.lastDribbleAt = now;
    this.dribbleArmed = false;
    this.dribbleTriggerY = sample.y;
    return {
      type: 'DRIBBLE',
      reason: 'downward_gesture',
      timestamp: now,
      confidence: sample.conf,
      source: sample.source,
      anchor: { ...sample.anchor },
      features: {
        anchor: { ...sample.anchor },
        wrist_velocity_2d: sample.wristVelocity,
        palm_velocity_2d: sample.palmVelocity,
        elbow_angle_deg: sample.elbow,
        hand_open_score: sample.openScore,
        world_available: sample.worldAvailable,
        wrist_height_m: round(sample.heightM, 4),
        elbow_angle_3d_deg: round(sample.elbow3d, 2),
        arm_extension: round(sample.extension, 4),
        wrist_world: sample.wristWorld ? [...sample.wristWorld] : null,
        downward_displacement: round(displacement, 4),
        downward_speed: round(maxDownSpeed, 4),
        hand_confidence: sample.handConf,
        pose_confidence: sample.poseConf,
      },
    };
  }

  _detectShot(sample, now) {
    const cfg = this.cfg.actions?.shot || {};
    if (now - this.lastShotAt < Number(cfg.cooldown_ms ?? 700)) return null;

    const win = this._window(now, Number(cfg.window_ms ?? 450));
    if (win.length < 2) return null;

    // 窗口内最低点（y 最大）→ 当前点：向上位移
    let lowest = win[0];
    for (const s of win) if (s.y > lowest.y) lowest = s;
    const upwardDisplacement = lowest.y - sample.y;
    if (upwardDisplacement < Number(cfg.min_upward_displacement ?? 0.08)) return null;

    let maxUpSpeed = 0;
    for (const s of win) maxUpSpeed = Math.max(maxUpSpeed, -s.vyPalm, -s.vyWrist);
    const currentUp = Math.max(-sample.vyPalm, -sample.vyWrist);
    if (maxUpSpeed < Number(cfg.min_upward_wrist_speed ?? 0.8)) return null;
    if (currentUp <= 0) return null; // 释放必须发生在上升阶段

    // 肘部伸展：窗口内最小肘角（最弯曲）到当前肘角的增量
    let minElbow = Infinity;
    for (const s of win) {
      if (s.elbow > 0) minElbow = Math.min(minElbow, s.elbow);
    }
    const elbowDelta = minElbow !== Infinity && sample.elbow > 0 ? sample.elbow - minElbow : 0;
    if (elbowDelta < Number(cfg.min_elbow_extension_delta_deg ?? 18)) return null;

    this.lastShotAt = now;
    return {
      type: 'SHOT',
      reason: 'upward_release_with_elbow_extension',
      timestamp: now,
      confidence: sample.conf,
      source: sample.source,
      anchor: { ...sample.anchor },
      features: {
        anchor: { ...sample.anchor },
        wrist_velocity_2d: sample.wristVelocity,
        palm_velocity_2d: sample.palmVelocity,
        elbow_angle_deg: sample.elbow,
        elbow_extension_delta_deg: round(elbowDelta, 2),
        world_available: sample.worldAvailable,
        wrist_height_m: round(sample.heightM, 4),
        elbow_angle_3d_deg: round(sample.elbow3d, 2),
        arm_extension: round(sample.extension, 4),
        wrist_world: sample.wristWorld ? [...sample.wristWorld] : null,
        upward_displacement: round(upwardDisplacement, 4),
        upward_wrist_speed: round(maxUpSpeed, 4),
        hand_open_score: sample.openScore,
        hand_confidence: sample.handConf,
        pose_confidence: sample.poseConf,
      },
    };
  }
}
