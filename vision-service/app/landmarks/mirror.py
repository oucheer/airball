"""镜像与左右手语义的统一处理模块（SPEC §5.3：镜像变换集中在一处）。

约定：
1. 推理在**未镜像**的原始采集帧上进行。
2. MediaPipe Hand Landmarker 的 handedness 假设输入是自拍镜像画面，因此对原始帧结果
   必须交换 Left/Right，得到“用户真实左右手”。
3. 若 mirror_preview=True（默认），输出坐标与预览画面统一水平翻转：
   x' = 1 - x；速度 vx' = -vx；预览图水平翻转。
   左右手标签不随镜像变化，始终代表用户真实左右手。
4. 客户端（映射/动作识别/UI）直接使用本模块输出后的坐标，不再做二次镜像。
"""
from __future__ import annotations

from typing import Any


def swap_handedness_label(label: str) -> str:
    if label == "Left":
        return "Right"
    if label == "Right":
        return "Left"
    return label


def flip_point_x(point: dict[str, Any]) -> dict[str, Any]:
    out = dict(point)
    if "x" in out and out["x"] is not None:
        out["x"] = round(1.0 - float(out["x"]), 5)
    return out


def flip_world_x(point: dict[str, Any]) -> dict[str, Any]:
    """世界坐标（米制、原点在人体中心）镜像：x → -x。"""
    out = dict(point)
    if "x" in out and out["x"] is not None:
        out["x"] = round(-float(out["x"]), 5)
    return out


def mirror_pose_points(pose_points: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [flip_point_x(p) for p in pose_points]


def mirror_world_points(points: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [flip_world_x(p) for p in points]


def mirror_hands(hands: list[dict[str, Any]]) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    for hand in hands:
        out = dict(hand)
        out["landmarks"] = [flip_point_x(p) for p in hand["landmarks"]]
        if hand.get("world_landmarks"):
            out["world_landmarks"] = [flip_world_x(p) for p in hand["world_landmarks"]]
        palm = dict(hand["palm_center"])
        palm["x"] = round(1.0 - float(palm.get("x", 0.0)), 5)
        out["palm_center"] = palm
        result.append(out)
    return result


def mirror_velocity(vx: float, vy: float) -> tuple[float, float]:
    """镜像坐标系下的二维速度（图像坐标，y 向下）。"""
    return -float(vx), float(vy)


def mirror_anchor(anchor: dict[str, Any] | None) -> dict[str, Any] | None:
    if not anchor:
        return anchor
    out = dict(anchor)
    out["x"] = round(1.0 - float(out.get("x", 0.0)), 5)
    return out


def apply_output_mirror(
    pose_points: list[dict[str, Any]],
    hands: list[dict[str, Any]],
    features: dict[str, Any],
    mirror: bool,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, Any]]:
    """按 mirror_preview 统一翻转输出坐标与速度。"""
    if not mirror:
        return pose_points, hands, features
    pose_out = mirror_pose_points(pose_points)
    hands_out = mirror_hands(hands)
    feats = dict(features)
    for key in ("wrist_velocity_2d", "palm_velocity_2d"):
        if isinstance(feats.get(key), (list, tuple)) and len(feats[key]) == 2:
            vx, vy = mirror_velocity(feats[key][0], feats[key][1])
            feats[key] = [vx, vy]
    if feats.get("anchor_2d"):
        feats["anchor_2d"] = mirror_anchor(feats["anchor_2d"])
    if isinstance(feats.get("hands"), dict):
        mirrored_hands: dict[str, Any] = {}
        for label, hf in feats["hands"].items():
            item = dict(hf)
            for key in ("wrist_velocity_2d", "palm_velocity_2d"):
                if isinstance(item.get(key), (list, tuple)) and len(item[key]) == 2:
                    vx, vy = mirror_velocity(item[key][0], item[key][1])
                    item[key] = [vx, vy]
            if item.get("anchor"):
                item["anchor"] = mirror_anchor(item["anchor"])
            if item.get("wrist"):
                item["wrist"] = mirror_anchor(item["wrist"])
            mirrored_hands[label] = item
        feats["hands"] = mirrored_hands
    return pose_out, hands_out, feats
