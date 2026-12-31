/**
 * 投篮出手动作 3D 质量评估。
 *
 * 输入为视觉服务 / 模拟源输出的米制世界坐标特征（见 docs/web-pose-training.md §10.4）：
 *   - wrist_height_m：出手瞬间手腕高出髋中点的米数（y 轴向下为正，特征已取反）
 *   - elbow_angle_3d_deg：肩-肘-腕 3D 夹角，完全伸直 = 180°
 *   - arm_extension：肩腕直线距离 /（上臂 + 前臂），完全伸直 = 1
 *
 * 评分只用于训练反馈，不参与命中判定，也不改变动作触发阈值。
 */
export const SHOT_FORM_THRESHOLDS = Object.freeze({
  heightMin: 0.25,
  heightFull: 0.75, // 手腕高出髋中点 0.75 m 约到头顶/额上出手
  elbowMin: 80,
  elbowFull: 140, // 出手瞬间肘部接近伸直
  extMin: 0.55,
  extFull: 0.9,
  weights: Object.freeze({ height: 0.4, elbow: 0.3, extension: 0.3 }),
});

const LEVELS = Object.freeze([
  { min: 80, label: '优秀', key: 'great' },
  { min: 65, label: '良好', key: 'good' },
  { min: 45, label: '一般', key: 'fair' },
  { min: 0, label: '需改进', key: 'poor' },
]);

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function norm(v, lo, hi) {
  if (hi <= lo) return 0;
  return Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
}

function round(v, digits) {
  const p = 10 ** digits;
  return Math.round(v * p) / p;
}

/** 按阈值给出每个维度的 0..1 得分与文字建议。 */
export function evaluateShotMetrics({ wrist_height_m: height, elbow_angle_3d_deg: elbow, arm_extension: extension }) {
  const t = SHOT_FORM_THRESHOLDS;
  const h = num(height);
  const e = num(elbow);
  const x = num(extension);
  const sHeight = norm(h, t.heightMin, t.heightFull);
  const sElbow = norm(e, t.elbowMin, t.elbowFull);
  const sExt = norm(x, t.extMin, t.extFull);
  const score = Math.round(100 * (sHeight * t.weights.height + sElbow * t.weights.elbow + sExt * t.weights.extension));
  const level = LEVELS.find((l) => score >= l.min) || LEVELS[LEVELS.length - 1];

  const tips = [];
  if (h < 0.45) tips.push('出手点偏低：尽量在额头上方举球出手');
  if (e < 120) tips.push('出手时肘部未伸直：向上充分伸展手臂');
  if (x < 0.8) tips.push('手臂伸展不足：出手后保持“压腕”跟随动作');

  return {
    available: true,
    score,
    level: level.label,
    levelKey: level.key,
    metrics: {
      wrist_height_m: round(h, 4),
      elbow_angle_3d_deg: round(e, 2),
      arm_extension: round(x, 4),
    },
    parts: { height: round(sHeight, 3), elbow: round(sElbow, 3), extension: round(sExt, 3) },
    tips,
  };
}

/** 从 SHOT 事件 features 评估出手质量；无 3D 数据时 available=false。 */
export function evaluateShotForm(features) {
  const f = features || {};
  const hasWorld =
    f.world_available === true &&
    f.wrist_world !== undefined &&
    f.wrist_world !== null &&
    Number.isFinite(Number(f.wrist_height_m)) &&
    Number(f.elbow_angle_3d_deg) > 0;
  if (!hasWorld) {
    return {
      available: false,
      score: null,
      level: '--',
      levelKey: 'none',
      metrics: null,
      parts: null,
      tips: [],
    };
  }
  return evaluateShotMetrics(f);
}

/** 汇总多次出手：平均指标 + 重新按平均指标评分（简单、可解释）。 */
export function summarizeShotForms(forms) {
  const list = (Array.isArray(forms) ? forms : []).filter((f) => f && f.available && f.metrics);
  if (list.length === 0) return null;
  const avg = (key) => list.reduce((s, f) => s + num(f.metrics[key]), 0) / list.length;
  const metrics = {
    wrist_height_m: avg('wrist_height_m'),
    elbow_angle_3d_deg: avg('elbow_angle_3d_deg'),
    arm_extension: avg('arm_extension'),
  };
  const overall = evaluateShotMetrics(metrics);
  return {
    samples: list.length,
    avg_wrist_height_m: round(metrics.wrist_height_m, 4),
    avg_elbow_angle_3d_deg: round(metrics.elbow_angle_3d_deg, 2),
    avg_arm_extension: round(metrics.arm_extension, 4),
    score: overall.score,
    level: overall.level,
    levelKey: overall.levelKey,
    tips: overall.tips,
  };
}
