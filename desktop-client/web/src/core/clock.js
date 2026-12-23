/** 时间与格式化工具。 */
export const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
export const wallMs = () => Date.now();

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function round(v, digits = 2) {
  const f = 10 ** digits;
  return Math.round((Number(v) || 0) * f) / f;
}

export function p95(values) {
  if (!values || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

export function median(values) {
  if (!values || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
