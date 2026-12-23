import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampAnchorY, mapHandToStage } from '../web/src/mapping/coordinateMapper.js';
import { mapReleaseVelocity } from '../web/src/mapping/shotVector.js';
import { DEFAULT_CONFIG } from '../web/src/core/config.js';

const mapping = DEFAULT_CONFIG.mapping;
const profile = { center_x: 0.5, center_y: 0.6, half_width: 0.4, half_height: 0.6 };

test('mapHandToStage: 中心点映射到 offset_y 与 control_plane_z', () => {
  const p = mapHandToStage({ x: 0.5, y: 0.6, z: 0 }, profile, mapping);
  assert.equal(p.x, 0);
  assert.equal(p.y, mapping.interaction_plane.offset_y);
  assert.equal(p.z, mapping.interaction_plane.control_plane_z);
});

test('mapHandToStage: 边界与钳制', () => {
  const right = mapHandToStage({ x: 0.9, y: 0.6 }, profile, mapping);
  assert.equal(right.x, mapping.interaction_plane.range_x);
  const top = mapHandToStage({ x: 0.5, y: 0.0 }, profile, mapping);
  assert.equal(top.y, mapping.interaction_plane.range_y + mapping.interaction_plane.offset_y);
  const bottom = mapHandToStage({ x: 0.5, y: 1.5 }, profile, mapping);
  assert.ok(Math.abs(bottom.y - (mapping.interaction_plane.offset_y - mapping.interaction_plane.range_y)) < 1e-9);
  // 超出有效范围时钳制，不产生 NaN
  const out = mapHandToStage({ x: 1.5, y: 1.5 }, profile, mapping);
  assert.ok(Number.isFinite(out.x) && Number.isFinite(out.y));
  assert.equal(out.x, mapping.interaction_plane.range_x);
  assert.ok(Math.abs(out.y - (mapping.interaction_plane.offset_y - mapping.interaction_plane.range_y)) < 1e-9);
});

test('mapHandToStage: 无效输入返回 null', () => {
  assert.equal(mapHandToStage(null, profile, mapping), null);
  assert.equal(mapHandToStage({ x: 0.5, y: 0.5 }, null, mapping), null);
});

test('mapHandToStage: 相对深度仅在开启时叠加且限幅', () => {
  const base = mapHandToStage({ x: 0.5, y: 0.6, z: 5 }, profile, mapping);
  assert.equal(base.z, mapping.interaction_plane.control_plane_z);
  const cfg = { interaction_plane: { ...mapping.interaction_plane, use_relative_depth: true } };
  const withDepth = mapHandToStage({ x: 0.5, y: 0.6, z: 5 }, profile, cfg);
  assert.ok(Math.abs(withDepth.z - mapping.interaction_plane.control_plane_z) <= mapping.interaction_plane.max_depth_offset);
});

test('clampAnchorY 保持球心最低高度', () => {
  assert.deepEqual(clampAnchorY({ x: 0.1, y: -1, z: 0 }, 0.3), { x: 0.1, y: 0.3, z: 0 });
  assert.deepEqual(clampAnchorY({ x: 0.1, y: 1.2, z: 0 }, 0.3), { x: 0.1, y: 1.2, z: 0 });
});

test('mapReleaseVelocity: 典型投篮的向量与限幅', () => {
  const cfg = DEFAULT_CONFIG.basketball.shot;
  const v = mapReleaseVelocity({ wrist_velocity_2d: [0.0, -2.0], palm_velocity_2d: [0.0, -2.0] }, cfg);
  assert.equal(v.x, 0);
  assert.equal(v.y, 3.2 + 1.1 * 2.0);
  assert.equal(v.z, cfg.forward_speed);
  assert.ok(v.speed > 0 && v.speed <= cfg.max_launch_speed);
});

test('mapReleaseVelocity: 横向速度限幅与方向', () => {
  const cfg = DEFAULT_CONFIG.basketball.shot;
  const right = mapReleaseVelocity({ wrist_velocity_2d: [10, 0], palm_velocity_2d: [10, 0] }, cfg);
  assert.equal(right.x, cfg.max_lateral_speed);
  const left = mapReleaseVelocity({ wrist_velocity_2d: [-10, 0], palm_velocity_2d: [-10, 0] }, cfg);
  assert.equal(left.x, -cfg.max_lateral_speed);
});

test('mapReleaseVelocity: 向上速度为 0 时仍满足最小竖直速度；总速度不超上限', () => {
  const cfg = DEFAULT_CONFIG.basketball.shot;
  const v0 = mapReleaseVelocity({ wrist_velocity_2d: [0, 0], palm_velocity_2d: [0, 0] }, cfg);
  assert.ok(v0.y >= cfg.min_vertical_speed);
  const vHigh = mapReleaseVelocity({ wrist_velocity_2d: [3, -30], palm_velocity_2d: [3, -30] }, cfg);
  assert.ok(vHigh.y <= cfg.max_vertical_speed);
  assert.ok(vHigh.speed <= cfg.max_launch_speed + 1e-6);
  assert.ok(Math.abs(vHigh.x) <= cfg.max_lateral_speed);
});

test('mapReleaseVelocity: 缺失输入不产生 NaN', () => {
  const v = mapReleaseVelocity({}, DEFAULT_CONFIG.basketball.shot);
  assert.ok(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z));
  assert.ok(v.y >= DEFAULT_CONFIG.basketball.shot.min_vertical_speed);
});
