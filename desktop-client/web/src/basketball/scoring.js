/**
 * 得分判定（SPEC §9.5）：
 * 1) 球心必须从篮筐平面上方、向下穿过（向下穿越事件）；
 * 2) 穿越时水平偏移在得分半径内 → 记为候选；
 * 3) 候选后球必须在限定时间内继续下降到篮筐平面以下（球心低于篮筐 score_confirm_depth），
 *    确认“真正穿过篮筐”，擦碰/弹回不计分。
 * 与渲染/UI 无关，可独立单元测试。
 */
export class ScoreJudge {
  constructor(hoopConfig) {
    this.cfg = hoopConfig || {};
    this.scored = false;
    this.candidate = null;
  }

  reset() {
    this.scored = false;
    this.candidate = null;
  }

  /**
   * @param {{x:number,y:number,z:number}} prev 上一物理帧球心位置
   * @param {{x:number,y:number,z:number}} curr 当前物理帧球心位置
   * @param {number} [now] 当前时间（毫秒），用于候选超时
   */
  update(prev, curr, now = 0) {
    if (!this.cfg.score_trigger_enabled) return { scored: false, horizontalOffset: null, reason: 'disabled' };
    if (this.scored) return { scored: false, horizontalOffset: null, reason: 'already_scored' };
    if (!prev || !curr) return { scored: false, horizontalOffset: null };
    const rim = this.cfg.rim_center || [0, 2.75, 3.0];
    const [rx, ry, rz] = rim;
    const confirmDepth = Number(this.cfg.score_confirm_depth ?? 0.12);
    const confirmTimeout = Number(this.cfg.score_confirm_timeout_ms ?? 450);

    // 已有候选：确认球继续下降穿过篮筐，或判定弹回/超时
    if (this.candidate) {
      if (curr.y <= ry - confirmDepth && curr.y < prev.y + 1e-6) {
        this.scored = true;
        const offset = this.candidate.horizontalOffset;
        this.candidate = null;
        return { scored: true, horizontalOffset: offset, confirmed: true };
      }
      if (curr.y > ry + 0.15) {
        this.candidate = null;
        return { scored: false, horizontalOffset: null, reason: 'bounced_out' };
      }
      if (now && this.candidate.startedAt && now - this.candidate.startedAt > confirmTimeout) {
        this.candidate = null;
        return { scored: false, horizontalOffset: null, reason: 'confirm_timeout' };
      }
      return { scored: false, horizontalOffset: this.candidate.horizontalOffset, pending: true };
    }

    // 向下穿过篮筐平面
    const crossedDownward = prev.y > ry && curr.y <= ry && curr.y < prev.y;
    if (!crossedDownward) return { scored: false, horizontalOffset: null, reason: 'no_downward_crossing' };
    const t = (prev.y - ry) / (prev.y - curr.y);
    const cx = prev.x + (curr.x - prev.x) * t;
    const cz = prev.z + (curr.z - prev.z) * t;
    const horizontalOffset = Math.hypot(cx - rx, cz - rz);
    const radius = Number(this.cfg.score_radius ?? 0.15);
    if (horizontalOffset <= radius) {
      this.candidate = { horizontalOffset, startedAt: now, crossing: { x: cx, y: ry, z: cz } };
      return { scored: false, horizontalOffset, pending: true, reason: 'candidate' };
    }
    return { scored: false, horizontalOffset, reason: 'outside_score_radius' };
  }
}
