/**
 * 2D 图像坐标 → 虚拟交互平面映射（SPEC §5.3）。
 *
 * 输入坐标约定（由视觉服务 landmarks.mirror 统一）：
 * - x 从左到右 [0,1]，y 从上到下 [0,1]；已按 mirror_preview 翻转。
 * - 本模块不做镜像变换。
 * 输出：虚拟交互空间 {x, y, z}（虚拟尺度单位，不代表真人真实位移米数）。
 */
import { clamp } from '../core/clock.js';

export function mapHandToStage(anchor, profile, mappingConfig) {
  const plane = mappingConfig?.interaction_plane || mappingConfig || {};
  if (!anchor || !profile) return null;
  const halfW = Number(profile.half_width) || 0.35;
  const halfH = Number(profile.half_height) || 0.6;
  const u = (Number(anchor.x) - Number(profile.center_x)) / halfW;
  const v = (Number(profile.center_y) - Number(anchor.y)) / halfH;
  const rangeX = Number(plane.range_x ?? 2.0);
  const rangeY = Number(plane.range_y ?? 1.0);
  const offsetY = Number(plane.offset_y ?? 1.15);
  let x = clamp(u, -1, 1) * rangeX;
  let y = clamp(v, -1, 1) * rangeY + offsetY;
  let z = Number(plane.control_plane_z ?? 0.0);
  if (plane.use_relative_depth && anchor.z !== undefined && anchor.z !== null) {
    const maxOff = Number(plane.max_depth_offset ?? 0.15);
    z += clamp(Number(anchor.z) * Number(plane.relative_depth_scale ?? 0.1), -maxOff, maxOff);
  }
  return { x: round4(x), y: round4(y), z: round4(z) };
}

/** 附着/重接时限制球心不低于最小高度，避免陷入地面。 */
export function clampAnchorY(anchor, minY = 0.3) {
  if (!anchor) return anchor;
  return { x: anchor.x, y: Math.max(minY, anchor.y), z: anchor.z };
}

function round4(v) {
  return Math.round(v * 10000) / 10000;
}
