/**
 * 投篮释放向量估算（SPEC §5.4）。
 *
 * 单摄像头不能可靠给出真实 3D 出手速度：用校准后的二维手腕速度、肘部伸展特征
 * 与可配置前向基准速度构造虚拟 3D 释放向量；仅用于虚拟物理，不代表真实空间速度。
 */
import { clamp } from '../core/clock.js';

export function mapReleaseVelocity(features, shotConfig) {
  const cfg = shotConfig || {};
  const wristV = features?.wrist_velocity_2d || [0, 0];
  const palmV = features?.palm_velocity_2d || [0, 0];
  // 取手腕与掌心速度中较大的向上/横向分量，减少单点噪声影响
  const vxRaw = Math.abs(wristV[0]) >= Math.abs(palmV[0]) ? wristV[0] : palmV[0];
  const upwardWrist = Math.max(0, -Number(wristV[1]) || 0);
  const upwardPalm = Math.max(0, -Number(palmV[1]) || 0);
  const upward = Math.max(upwardWrist, upwardPalm);

  const maxLateral = Number(cfg.max_lateral_speed ?? 2.2);
  const lateralGain = Number(cfg.lateral_gain ?? 1.2);
  const verticalGain = Number(cfg.vertical_gain ?? 2.4);
  const baseUpward = Number(cfg.base_upward_speed ?? 0.6);
  const minVy = Number(cfg.min_vertical_speed ?? 1.8);
  const maxVy = Number(cfg.max_vertical_speed ?? 7.5);
  const forward = Number(cfg.forward_speed ?? 4.5);
  const minSpeed = Number(cfg.min_launch_speed ?? 2.0);
  const maxSpeed = Number(cfg.max_launch_speed ?? 11.0);

  let vx = clamp(vxRaw * lateralGain, -maxLateral, maxLateral);
  let vy = clamp(upward * verticalGain + baseUpward, minVy, maxVy);
  let vz = forward;

  let speed = Math.hypot(vx, vy, vz);
  if (speed > maxSpeed && speed > 0) {
    const k = maxSpeed / speed;
    vx *= k;
    vy *= k;
    vz *= k;
    speed = maxSpeed;
  } else if (speed < minSpeed && speed > 0) {
    const k = minSpeed / speed;
    vx *= k;
    vy *= k;
    vz *= k;
    speed = minSpeed;
  }
  return {
    x: round4(vx),
    y: round4(vy),
    z: round4(vz),
    speed: round4(speed),
    debug: {
      upward_wrist_speed: round4(upward),
      lateral_input: round4(vxRaw),
      clamped: speed >= maxSpeed || speed <= minSpeed,
    },
  };
}

function round4(v) {
  return Math.round(v * 10000) / 10000;
}
