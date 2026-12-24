/**
 * 篮球对象控制器：虚拟持球跟随、运球释放、投篮释放、物理飞行、得分/未命中与重置。
 * 纯逻辑（不依赖 DOM/Three.js），物理由 PhysicsWorld（cannon-es）完成。
 */
import { clamp } from '../core/clock.js';
import { ScoreJudge } from './scoring.js';

export const BALL_STATES = Object.freeze({
  ATTACHED: 'ATTACHED',
  DRIBBLING: 'DRIBBLING',
  IN_FLIGHT: 'IN_FLIGHT',
  SCORED: 'SCORED',
  MISSED: 'MISSED',
});

export const BALL_STATE_LABELS = Object.freeze({
  ATTACHED: { zh: '附着', en: 'ATTACHED' },
  DRIBBLING: { zh: '下落/反弹', en: 'DRIBBLING' },
  IN_FLIGHT: { zh: '飞行', en: 'IN FLIGHT' },
  SCORED: { zh: '命中', en: 'SCORED' },
  MISSED: { zh: '未命中', en: 'MISSED' },
});

export class BasketballController {
  constructor({ config, physics, now = () => Date.now(), onEvent = null }) {
    this.cfg = config;
    this.physics = physics;
    this.now = now;
    this.onEvent = onEvent;
    this.radius = physics.ballRadius;
    this.state = BALL_STATES.ATTACHED;
    this.anchor = { x: 0, y: 1.15, z: 0 };
    this.anchorValid = true;
    this.autoReattach = false;
    this.scoreJudge = new ScoreJudge(config.hoop);
    this.trail = [];
    this.events = [];
    this._prevPos = null;
    this._attachTime = this.now();
    this._dribbleStart = 0;
    this._flightStart = 0;
    this._scoredAt = 0;
    this._missedAt = 0;
    this.lastTriggerReason = 'init';
    this.lastRelease = null;
    this._emit('INIT', {});
    this.attachTo({ x: 0, y: 1.15, z: 0 }, 'init');
  }

  _emit(type, detail = {}) {
    const evt = { type, state: this.state, detail, timestamp: this.now() };
    this.events.push(evt);
    if (this.events.length > 150) this.events.shift();
    if (this.onEvent) {
      try {
        this.onEvent(evt);
      } catch (err) {
        console.error('[basketball] event handler error', err);
      }
    }
  }

  _clampTarget(anchor) {
    const minY = this.cfg.ball.floor_y + this.radius + 0.12;
    return {
      x: clamp(Number(anchor.x) || 0, -6, 6),
      y: Math.max(minY, Number(anchor.y) || minY),
      z: clamp(Number(anchor.z) || 0, -2, 6),
    };
  }

  attachTo(anchor, reason = 'attach') {
    if (anchor) this.anchor = { x: anchor.x, y: anchor.y, z: anchor.z };
    const target = this._clampTarget(this.anchor);
    this.physics.setBallKinematic();
    this.physics.ballBody.position.set(target.x, target.y, target.z);
    this.state = BALL_STATES.ATTACHED;
    this._attachTime = this.now();
    this.scoreJudge.reset();
    this.trail = [];
    this._prevPos = { x: target.x, y: target.y, z: target.z };
    this.lastTriggerReason = reason;
    this._emit('ATTACHED', { reason, anchor: { ...target } });
  }

  resetTo(anchor) {
    this.attachTo(anchor || this.anchor, 'manual_reset');
  }

  /** 运球触发：球脱离附着，进入动态物理下落。 */
  beginDribble(handVelocity2d, anchor) {
    if (this.state !== BALL_STATES.ATTACHED) return false;
    const body = this.physics.ballBody;
    const d = this.cfg.dribble;
    const hv = handVelocity2d || [0, 0];
    const downSpeed = Math.max(0, Number(hv[1]) || 0);
    const vx = clamp((Number(hv[0]) || 0) * Number(d.inherit_hand_velocity ?? 0.25) * 2.0, -1.2, 1.2);
    const vy = -(Number(d.initial_down_speed ?? 2.6) + clamp(downSpeed * Number(d.hand_speed_gain ?? 0.5), 0, 1.5));
    this.physics.setBallDynamic();
    body.velocity.set(vx, vy, 0);
    body.angularVelocity.set(2, 0, -vx);
    this.state = BALL_STATES.DRIBBLING;
    this._dribbleStart = this.now();
    this.lastTriggerReason = 'downward_gesture';
    this.scoreJudge.reset();
    this.trail = [];
    this._emit('DRIBBLE_START', {
      velocity: { x: vx, y: vy, z: 0 },
      hand_velocity_2d: [...hv],
      anchor: anchor ? { ...anchor } : null,
    });
    return true;
  }

  /** 投篮释放：球进入物理飞行，速度由估算的虚拟 3D 发射向量给出。 */
  release(velocity) {
    if (this.state !== BALL_STATES.ATTACHED) return false;
    const body = this.physics.ballBody;
    const maxSpeed = Math.min(Number(this.cfg.shot.max_launch_speed ?? 11), Number(this.cfg.ball.max_speed ?? 12));
    let vx = Number(velocity?.x) || 0;
    let vy = Number(velocity?.y) || 0;
    let vz = Number(velocity?.z) || 0;
    const speed = Math.hypot(vx, vy, vz);
    if (speed > maxSpeed && speed > 0) {
      const k = maxSpeed / speed;
      vx *= k;
      vy *= k;
      vz *= k;
    }
    this.physics.setBallDynamic();
    body.velocity.set(vx, vy, vz);
    // 后旋（视觉）：绕 X 轴负方向旋转
    body.angularVelocity.set(-5, 0, 0);
    this.state = BALL_STATES.IN_FLIGHT;
    this._flightStart = this.now();
    this.lastTriggerReason = 'upward_release_with_elbow_extension';
    this.lastRelease = { x: vx, y: vy, z: vz, speed: Math.hypot(vx, vy, vz) };
    this.scoreJudge.reset();
    this.trail = [];
    this._emit('SHOT_RELEASE', { velocity: this.lastRelease });
    return true;
  }

  _miss(reason, position) {
    this.state = BALL_STATES.MISSED;
    this._missedAt = this.now();
    this.lastTriggerReason = reason;
    this._emit('MISSED', { reason, position: { x: position.x, y: position.y, z: position.z } });
  }

  /**
   * 每帧更新。
   * @param {number} dt 秒
   * @param {{anchor?:object, anchorValid?:boolean, autoReattach?:boolean}} opts
   */
  update(dt, opts = {}) {
    const anchor = opts.anchor || this.anchor;
    const anchorValid = opts.anchorValid !== undefined ? Boolean(opts.anchorValid) : true;
    this.anchor = anchor;
    this.anchorValid = anchorValid;
    if (opts.autoReattach !== undefined) this.autoReattach = Boolean(opts.autoReattach);
    const stepDt = clamp(Number(dt) || 0, 0, 0.1);
    const body = this.physics.ballBody;
    const ballCfg = this.cfg.ball;

    if (this.state === BALL_STATES.ATTACHED) {
      if (anchorValid && anchor) {
        const target = this._clampTarget(anchor);
        const tau = Math.max(0.01, Number(ballCfg.follow_smoothing ?? 0.18));
        const alpha = 1 - Math.exp(-stepDt / tau);
        const cur = body.position;
        let dx = (target.x - cur.x) * alpha;
        let dy = (target.y - cur.y) * alpha;
        let dz = (target.z - cur.z) * alpha;
        const maxStep = Number(ballCfg.max_speed ?? 12) * stepDt;
        const dist = Math.hypot(dx, dy, dz);
        if (dist > maxStep && dist > 0) {
          const k = maxStep / dist;
          dx *= k;
          dy *= k;
          dz *= k;
        }
        body.position.set(cur.x + dx, cur.y + dy, cur.z + dz);
      }
      body.velocity.set(0, 0, 0);
      body.angularVelocity.set(0, 0, 0);
    }

    this.physics.step(stepDt);
    const pos = body.position;

    if (this.state !== BALL_STATES.ATTACHED) {
      const v = body.velocity;
      const speed = v.length();
      if (speed > Number(ballCfg.max_speed ?? 12) && speed > 0) {
        const k = Number(ballCfg.max_speed ?? 12) / speed;
        v.scale(k, v);
      }
      this.trail.push({ x: pos.x, y: pos.y, z: pos.z });
      if (this.trail.length > 90) this.trail.shift();
    }

    const t = this.now();
    if (this.state === BALL_STATES.DRIBBLING) {
      const elapsed = t - this._dribbleStart;
      const targetY = anchor ? Math.max(anchor.y, ballCfg.floor_y + this.radius + 0.12) : 0;
      const dist = anchor && anchorValid
        ? Math.hypot(pos.x - anchor.x, pos.y - targetY, pos.z - anchor.z)
        : Infinity;
      // 接球窗口：球已离开手部一段时间，且竖直速度接近顶点（|vy| 小于阈值，正在上升或回落都可能是顶点附近），
      // 同时球心进入手部可接区域。球高速下落穿过手部区域时不会“吸住”重接。
      if (
        elapsed >= Number(ballCfg.reacquire_min_air_time_ms ?? 180) &&
        Math.abs(body.velocity.y) <= Number(ballCfg.reacquire_max_vertical_speed ?? 0.6) &&
        dist <= Number(ballCfg.reacquire_radius ?? 0.35) &&
        anchorValid && anchor
      ) {
        this.attachTo(anchor, 'reacquired');
      } else if (elapsed >= Number(ballCfg.reset_timeout_ms ?? 4000)) {
        this.attachTo(anchor || this.anchor, 'dribble_timeout');
      }
    } else if (this.state === BALL_STATES.IN_FLIGHT) {
      const res = this._prevPos ? this.scoreJudge.update(this._prevPos, pos, t) : { scored: false };
      if (res.scored) {
        this.state = BALL_STATES.SCORED;
        this._scoredAt = t;
        this.lastTriggerReason = 'score_trigger';
        this._emit('SCORED', {
          horizontal_offset: res.horizontalOffset,
          position: { x: pos.x, y: pos.y, z: pos.z },
        });
      } else {
        const elapsed = t - this._flightStart;
        const bounds = this.cfg.stage.bounds;
        const outOfBounds =
          pos.x < bounds.min_x - 0.5 || pos.x > bounds.max_x + 0.5 ||
          pos.z < bounds.min_z - 1.0 || pos.z > bounds.max_z + 1.0;
        const hitFloor = pos.y <= ballCfg.floor_y + this.radius + 0.01 && elapsed > 120;
        if (outOfBounds) this._miss('out_of_bounds', pos);
        else if (hitFloor) this._miss('floor_contact', pos);
        else if (elapsed >= Number(this.cfg.shot.miss_timeout_ms ?? 4500)) this._miss('timeout', pos);
      }
    } else if (this.state === BALL_STATES.SCORED || this.state === BALL_STATES.MISSED) {
      const since = t - (this.state === BALL_STATES.SCORED ? this._scoredAt : this._missedAt);
      if (since >= Number(this.cfg.shot.reset_delay_ms ?? 1100) && this.autoReattach && anchorValid && anchor) {
        this.attachTo(anchor, 'reset_after_result');
      }
    }

    this._prevPos = { x: pos.x, y: pos.y, z: pos.z };
  }

  /** 渲染层需要的只读状态（位置/旋转/速度/轨迹/状态）。 */
  getRenderState() {
    const body = this.physics.ballBody;
    return {
      state: this.state,
      position: { x: body.position.x, y: body.position.y, z: body.position.z },
      quaternion: { x: body.quaternion.x, y: body.quaternion.y, z: body.quaternion.z, w: body.quaternion.w },
      velocity: { x: body.velocity.x, y: body.velocity.y, z: body.velocity.z },
      speed: body.velocity.length(),
      trail: this.trail.slice(-60),
    };
  }

  getDebugState() {
    const body = this.physics.ballBody;
    return {
      state: this.state,
      position: { x: round(body.position.x), y: round(body.position.y), z: round(body.position.z) },
      velocity: { x: round(body.velocity.x), y: round(body.velocity.y), z: round(body.velocity.z) },
      speed: round(body.velocity.length()),
      anchor: { x: round(this.anchor.x), y: round(this.anchor.y), z: round(this.anchor.z) },
      anchorValid: this.anchorValid,
      lastTriggerReason: this.lastTriggerReason,
      lastRelease: this.lastRelease,
      timeInStateMs: Math.round(this.now() - this._stateSince()),
    };
  }

  _stateSince() {
    if (this.state === BALL_STATES.DRIBBLING) return this._dribbleStart;
    if (this.state === BALL_STATES.IN_FLIGHT) return this._flightStart;
    if (this.state === BALL_STATES.SCORED) return this._scoredAt;
    if (this.state === BALL_STATES.MISSED) return this._missedAt;
    return this._attachTime;
  }
}

function round(v) {
  return Math.round((Number(v) || 0) * 1000) / 1000;
}
