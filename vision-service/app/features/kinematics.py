"""纯函数运动学计算（可单元测试）。"""
from __future__ import annotations

import math
from typing import Any

from app.landmarks.schema import FINGERTIP_INDICES, PALM_INDICES, palm_center_from_points


def _finite(value: Any, default: float = 0.0) -> float:
    try:
        f = float(value)
    except (TypeError, ValueError):
        return default
    if f != f or f in (float("inf"), float("-inf")):
        return default
    return f


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def distance2d(a: dict[str, Any], b: dict[str, Any]) -> float:
    return math.hypot(_finite(a.get("x")) - _finite(b.get("x")), _finite(a.get("y")) - _finite(b.get("y")))


def distance3d(a: dict[str, Any], b: dict[str, Any]) -> float:
    return math.sqrt(
        (_finite(a.get("x")) - _finite(b.get("x"))) ** 2
        + (_finite(a.get("y")) - _finite(b.get("y"))) ** 2
        + (_finite(a.get("z")) - _finite(b.get("z"))) ** 2
    )


def elbow_angle(shoulder: dict[str, Any], elbow: dict[str, Any], wrist: dict[str, Any]) -> float:
    """肘关节角度（度）。手臂完全伸直 = 180°，弯曲 = 更小。输入非法时返回 0。"""
    ax = _finite(shoulder.get("x")) - _finite(elbow.get("x"))
    ay = _finite(shoulder.get("y")) - _finite(elbow.get("y"))
    bx = _finite(wrist.get("x")) - _finite(elbow.get("x"))
    by = _finite(wrist.get("y")) - _finite(elbow.get("y"))
    na = math.hypot(ax, ay)
    nb = math.hypot(bx, by)
    if na < 1e-6 or nb < 1e-6:
        return 0.0
    cos_val = clamp((ax * bx + ay * by) / (na * nb), -1.0, 1.0)
    return round(math.degrees(math.acos(cos_val)), 2)


def elbow_angle_3d(shoulder: dict[str, Any], elbow: dict[str, Any], wrist: dict[str, Any]) -> float:
    """三维肘关节角度（度，米制世界坐标）。完全伸直 = 180°；输入非法时返回 0。"""
    ax = _finite(shoulder.get("x")) - _finite(elbow.get("x"))
    ay = _finite(shoulder.get("y")) - _finite(elbow.get("y"))
    az = _finite(shoulder.get("z")) - _finite(elbow.get("z"))
    bx = _finite(wrist.get("x")) - _finite(elbow.get("x"))
    by = _finite(wrist.get("y")) - _finite(elbow.get("y"))
    bz = _finite(wrist.get("z")) - _finite(elbow.get("z"))
    na = math.sqrt(ax * ax + ay * ay + az * az)
    nb = math.sqrt(bx * bx + by * by + bz * bz)
    if na < 1e-6 or nb < 1e-6:
        return 0.0
    cos_val = clamp((ax * bx + ay * by + az * bz) / (na * nb), -1.0, 1.0)
    return round(math.degrees(math.acos(cos_val)), 2)


def arm_extension_ratio(shoulder: dict[str, Any], elbow: dict[str, Any], wrist: dict[str, Any]) -> float:
    """手臂伸展度 = 肩腕直线距离 / (上臂 + 前臂长度)，1.0 表示完全伸直。"""
    upper = distance3d(shoulder, elbow)
    fore = distance3d(elbow, wrist)
    if upper + fore < 1e-6:
        return 0.0
    return round(clamp(distance3d(shoulder, wrist) / (upper + fore), 0.0, 1.0), 4)


def speed_2d(prev: dict[str, Any] | None, curr: dict[str, Any], dt: float) -> tuple[float, float]:
    """图像平面速度（单位/秒）。x 向右为正，y 向下为正。"""
    if prev is None:
        return 0.0, 0.0
    raw_values = (prev.get("x"), prev.get("y"), curr.get("x"), curr.get("y"))
    for value in raw_values:
        try:
            f = float(value)
        except (TypeError, ValueError):
            return 0.0, 0.0
        if f != f or f in (float("inf"), float("-inf")):
            return 0.0, 0.0
    dt = clamp(float(dt), 1.0 / 240.0, 0.25)
    vx = (_finite(curr.get("x")) - _finite(prev.get("x"))) / dt
    vy = (_finite(curr.get("y")) - _finite(prev.get("y"))) / dt
    if vx != vx or vy != vy or abs(vx) > 50 or abs(vy) > 50:
        return 0.0, 0.0
    return round(vx, 4), round(vy, 4)


def hand_open_score(landmarks: list[dict[str, Any]]) -> float:
    """手掌张开分数 [0,1]。

    ratio = 指尖到掌心平均距离 / 手掌尺度（wrist → middle_mcp）。
    握拳约 0.5~0.9，张开约 1.3~2.0；线性映射到 [0,1]。
    """
    pts = list(landmarks)
    if len(pts) < 21:
        return 0.0
    palm = palm_center_from_points(pts)
    scale = distance2d(pts[0], pts[9])
    if scale < 1e-5:
        return 0.0
    tip_dist = sum(distance2d(palm, pts[i]) for i in FINGERTIP_INDICES) / float(len(FINGERTIP_INDICES))
    ratio = tip_dist / scale
    # 实测：握拳 ratio ≈ 0.5~0.9，张开 ratio ≈ 1.3~2.0
    return round(clamp((ratio - 0.75) / 1.25, 0.0, 1.0), 4)


def resolve_arm_side(pose_points: list[dict[str, Any]], hand_wrist: dict[str, Any] | None) -> str:
    """根据手部位置就近选择 Pose 手臂侧别（left/right），避免左右标签语义歧义。"""
    if not hand_wrist or len(pose_points) < 33:
        return "right"
    left_wrist = pose_points[15]
    right_wrist = pose_points[16]
    if distance2d(hand_wrist, left_wrist) <= distance2d(hand_wrist, right_wrist):
        return "left"
    return "right"


def arm_elbow_angle(pose_points: list[dict[str, Any]], side: str) -> float:
    """使用 Pose 关键点计算指定侧肘角度。"""
    if len(pose_points) < 33:
        return 0.0
    if side == "left":
        shoulder, elbow, wrist = pose_points[11], pose_points[13], pose_points[15]
    else:
        shoulder, elbow, wrist = pose_points[12], pose_points[14], pose_points[16]
    return elbow_angle(shoulder, elbow, wrist)


def pose_point(pose_points: list[dict[str, Any]], idx: int) -> dict[str, Any] | None:
    if 0 <= idx < len(pose_points):
        return pose_points[idx]
    return None
