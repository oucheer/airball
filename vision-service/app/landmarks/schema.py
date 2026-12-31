"""Landmark 数据模型与 schema 定义（SPEC §4.3）。

坐标约定：
- x 从左到右 [0,1]，y 从上到下 [0,1]；z 为模型相对深度（非米制）。
- handedness 始终表示“用户真实左右手”（Left = 用户左手，Right = 用户右手），
  与预览是否镜像无关。镜像只影响 x 坐标与预览画面。
- 缺失点不得删除数组元素：pose 检测到时固定 33 点；手检测到时固定 21 点。
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Iterable

POSE_LANDMARK_NAMES: list[str] = [
    "nose",
    "left_eye_inner", "left_eye", "left_eye_outer",
    "right_eye_inner", "right_eye", "right_eye_outer",
    "left_ear", "right_ear",
    "mouth_left", "mouth_right",
    "left_shoulder", "right_shoulder",
    "left_elbow", "right_elbow",
    "left_wrist", "right_wrist",
    "left_pinky", "right_pinky",
    "left_index", "right_index",
    "left_thumb", "right_thumb",
    "left_hip", "right_hip",
    "left_knee", "right_knee",
    "left_ankle", "right_ankle",
    "left_heel", "right_heel",
    "left_foot_index", "right_foot_index",
]

HAND_LANDMARK_NAMES: list[str] = [
    "wrist",
    "thumb_cmc", "thumb_mcp", "thumb_ip", "thumb_tip",
    "index_finger_mcp", "index_finger_pip", "index_finger_dip", "index_finger_tip",
    "middle_finger_mcp", "middle_finger_pip", "middle_finger_dip", "middle_finger_tip",
    "ring_finger_mcp", "ring_finger_pip", "ring_finger_dip", "ring_finger_tip",
    "pinky_mcp", "pinky_pip", "pinky_dip", "pinky_tip",
]

# 关键点索引（MediaPipe 标准）
POSE_LEFT_SHOULDER = 11
POSE_RIGHT_SHOULDER = 12
POSE_LEFT_ELBOW = 13
POSE_RIGHT_ELBOW = 14
POSE_LEFT_WRIST = 15
POSE_RIGHT_WRIST = 16
POSE_LEFT_HIP = 23
POSE_RIGHT_HIP = 24

PALM_INDICES = (0, 5, 9, 13, 17)
FINGERTIP_INDICES = (4, 8, 12, 16, 20)

assert len(POSE_LANDMARK_NAMES) == 33
assert len(HAND_LANDMARK_NAMES) == 21


@dataclass
class PoseLandmark:
    id: int
    name: str
    x: float
    y: float
    z: float
    visibility: float

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "x": round(self.x, 5),
            "y": round(self.y, 5),
            "z": round(self.z, 5),
            "visibility": round(self.visibility, 4),
        }


@dataclass
class HandLandmark:
    id: int
    name: str
    x: float
    y: float
    z: float

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "x": round(self.x, 5),
            "y": round(self.y, 5),
            "z": round(self.z, 5),
        }


@dataclass
class Hand:
    handedness: str
    confidence: float
    landmarks: list[HandLandmark] = field(default_factory=list)
    palm_center: dict[str, float] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "handedness": self.handedness,
            "confidence": round(self.confidence, 4),
            "landmarks": [lm.to_dict() for lm in self.landmarks],
            "palm_center": {k: round(v, 5) for k, v in self.palm_center.items()},
        }


def _finite(value: Any, default: float = 0.0) -> float:
    try:
        f = float(value)
    except (TypeError, ValueError):
        return default
    if f != f or f in (float("inf"), float("-inf")):
        return default
    return f


def palm_center_from_points(points: Iterable[dict[str, Any]]) -> dict[str, float]:
    """掌心中心 = 手腕 + 四个 MCP 关节的平均位置（索引 0,5,9,13,17）。"""
    pts = list(points)
    picked = [pts[i] for i in PALM_INDICES if i < len(pts)]
    if not picked:
        return {"x": 0.0, "y": 0.0, "z": 0.0}
    n = float(len(picked))
    return {
        "x": sum(_finite(p.get("x")) for p in picked) / n,
        "y": sum(_finite(p.get("y")) for p in picked) / n,
        "z": sum(_finite(p.get("z")) for p in picked) / n,
    }


def pose_landmarks_from_raw(raw_pose: Iterable[Any], mirror: bool = False) -> list[dict[str, Any]]:
    """将 MediaPipe 原始 pose 关键点转为带名称的 dict 列表（固定 33 点）。"""
    raw = list(raw_pose)
    result: list[dict[str, Any]] = []
    for idx in range(len(POSE_LANDMARK_NAMES)):
        if idx < len(raw):
            lm = raw[idx]
            x = _finite(getattr(lm, "x", 0.0))
            y = _finite(getattr(lm, "y", 0.0))
            z = _finite(getattr(lm, "z", 0.0))
            visibility = _finite(getattr(lm, "visibility", 0.0))
            presence = getattr(lm, "presence", None)
            if presence is not None:
                visibility = min(visibility, _finite(presence)) if visibility > 0 else _finite(presence)
        else:
            x = y = z = 0.0
            visibility = 0.0
        if mirror:
            x = 1.0 - x
        result.append(
            {
                "id": idx,
                "name": POSE_LANDMARK_NAMES[idx],
                "x": round(x, 5),
                "y": round(y, 5),
                "z": round(z, 5),
                "visibility": round(max(0.0, min(1.0, visibility)), 4),
            }
        )
    return result


def pose_world_from_raw(raw_world: Iterable[Any], mirror: bool = False) -> list[dict[str, Any]]:
    """将 MediaPipe pose_world_landmarks 转为米制 3D 点（固定 33 点）。

    坐标：原点在左右髋中点，y 轴向下为正，z 轴指向镜头深度方向（MediaPipe 约定），
    单位为米。mirror=True 时按世界系镜像翻转 x → -x（不是 1 - x）。
    """
    raw = list(raw_world)
    result: list[dict[str, Any]] = []
    for idx in range(len(POSE_LANDMARK_NAMES)):
        if idx < len(raw):
            lm = raw[idx]
            x = _finite(getattr(lm, "x", 0.0))
            y = _finite(getattr(lm, "y", 0.0))
            z = _finite(getattr(lm, "z", 0.0))
            visibility = _finite(getattr(lm, "visibility", 1.0), 1.0)
            presence = getattr(lm, "presence", None)
            if presence is not None:
                visibility = min(visibility, _finite(presence)) if visibility > 0 else _finite(presence)
        else:
            x = y = z = 0.0
            visibility = 0.0
        if mirror:
            x = -x
        result.append(
            {
                "id": idx,
                "name": POSE_LANDMARK_NAMES[idx],
                "x": round(x, 5),
                "y": round(y, 5),
                "z": round(z, 5),
                "visibility": round(max(0.0, min(1.0, visibility)), 4),
            }
        )
    return result


def hands_from_raw(
    raw_hand_landmarks: Iterable[Iterable[Any]],
    raw_handedness: Iterable[Iterable[Any]],
    mirror: bool = False,
    swap_handedness: bool = True,
    raw_hand_world_landmarks: Iterable[Iterable[Any]] | None = None,
) -> list[dict[str, Any]]:
    """转换手部结果。

    swap_handedness=True 表示输入给模型的帧未镜像，而 MediaPipe 手部模型假设输入为自拍镜像，
    因此需要交换左右手标签，得到用户真实左右手语义（见 landmarks/mirror.py）。
    raw_hand_world_landmarks 为可选的 hand_world_landmarks 列表（与 raw_hand_landmarks 同序），
    会作为 hand["world_landmarks"] 输出（米制，原点在手掌几何中心附近）。
    """
    from app.landmarks.mirror import swap_handedness_label

    raw_hands = list(raw_hand_landmarks or [])
    raw_labels = list(raw_handedness or [])
    raw_worlds = list(raw_hand_world_landmarks or [])
    hands: list[dict[str, Any]] = []
    for i, raw_points in enumerate(raw_hands):
        label = "Right"
        confidence = 0.0
        if i < len(raw_labels) and raw_labels[i]:
            category = raw_labels[i][0]
            label = str(getattr(category, "category_name", "Right"))
            confidence = _finite(getattr(category, "score", 0.0))
        if label not in ("Left", "Right"):
            label = "Right"
        if swap_handedness:
            label = swap_handedness_label(label)
        pts = list(raw_points)
        landmarks: list[dict[str, Any]] = []
        for idx in range(len(HAND_LANDMARK_NAMES)):
            if idx < len(pts):
                lm = pts[idx]
                x = _finite(getattr(lm, "x", 0.0))
                y = _finite(getattr(lm, "y", 0.0))
                z = _finite(getattr(lm, "z", 0.0))
            else:
                x = y = z = 0.0
            if mirror:
                x = 1.0 - x
            landmarks.append(
                {
                    "id": idx,
                    "name": HAND_LANDMARK_NAMES[idx],
                    "x": round(x, 5),
                    "y": round(y, 5),
                    "z": round(z, 5),
                }
            )
        palm = palm_center_from_points(landmarks)
        hand_dict: dict[str, Any] = {
            "handedness": label,
            "confidence": round(max(0.0, min(1.0, confidence)), 4),
            "landmarks": landmarks,
            "palm_center": {k: round(v, 5) for k, v in palm.items()},
        }
        if i < len(raw_worlds) and raw_worlds[i]:
            wpts = list(raw_worlds[i])
            world: list[dict[str, Any]] = []
            for widx in range(len(HAND_LANDMARK_NAMES)):
                if widx < len(wpts):
                    lm = wpts[widx]
                    wx = _finite(getattr(lm, "x", 0.0))
                    wy = _finite(getattr(lm, "y", 0.0))
                    wz = _finite(getattr(lm, "z", 0.0))
                else:
                    wx = wy = wz = 0.0
                if mirror:
                    wx = -wx
                world.append(
                    {
                        "id": widx,
                        "name": HAND_LANDMARK_NAMES[widx],
                        "x": round(wx, 5),
                        "y": round(wy, 5),
                        "z": round(wz, 5),
                    }
                )
            hand_dict["world_landmarks"] = world
        hands.append(hand_dict)
    # 同名手只保留置信度更高的一个
    best: dict[str, dict[str, Any]] = {}
    for hand in hands:
        key = hand["handedness"]
        if key not in best or hand["confidence"] > best[key]["confidence"]:
            best[key] = hand
    ordered = [best[k] for k in ("Left", "Right") if k in best]
    return ordered


def build_pose_message(pose_points: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """输出给客户端的 pose 数组（保持 33 点，字段裁剪）。"""
    return [
        {
            "id": p["id"],
            "name": p["name"],
            "x": p["x"],
            "y": p["y"],
            "z": p["z"],
            "visibility": p["visibility"],
        }
        for p in pose_points
    ]


def build_hands_message(hands: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for h in hands:
        item: dict[str, Any] = {
            "handedness": h["handedness"],
            "confidence": h["confidence"],
            "landmarks": h["landmarks"],
            "palm_center": h["palm_center"],
        }
        if "world_landmarks" in h:
            item["world_landmarks"] = h["world_landmarks"]
        out.append(item)
    return out
