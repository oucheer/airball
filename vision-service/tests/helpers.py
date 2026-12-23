"""合成关键点数据构造器（测试用）。"""
from __future__ import annotations

from app.landmarks.schema import HAND_LANDMARK_NAMES, POSE_LANDMARK_NAMES, palm_center_from_points


def make_pose(
    shoulder_x: float = 0.5,
    shoulder_y: float = 0.4,
    shoulder_half_width: float = 0.12,
    left_wrist: tuple[float, float] = (0.32, 0.62),
    right_wrist: tuple[float, float] = (0.68, 0.62),
    visibility: float = 0.95,
) -> list[dict]:
    """构造 33 点 pose。左右肩关于 shoulder_x 对称。"""
    pts = [{"id": i, "name": n, "x": 0.5, "y": 0.5, "z": 0.0, "visibility": 0.0} for i, n in enumerate(POSE_LANDMARK_NAMES)]
    for i in range(33):
        pts[i]["x"] = shoulder_x
        pts[i]["y"] = shoulder_y
        pts[i]["visibility"] = visibility
    pts[0].update(x=shoulder_x, y=shoulder_y - 0.15)
    pts[11].update(x=shoulder_x - shoulder_half_width, y=shoulder_y)
    pts[12].update(x=shoulder_x + shoulder_half_width, y=shoulder_y)
    pts[13].update(x=shoulder_x - shoulder_half_width - 0.04, y=shoulder_y + 0.14)
    pts[14].update(x=shoulder_x + shoulder_half_width + 0.04, y=shoulder_y + 0.14)
    pts[15].update(x=left_wrist[0], y=left_wrist[1])
    pts[16].update(x=right_wrist[0], y=right_wrist[1])
    pts[23].update(x=shoulder_x - shoulder_half_width * 0.8, y=shoulder_y + 0.25)
    pts[24].update(x=shoulder_x + shoulder_half_width * 0.8, y=shoulder_y + 0.25)
    pts[25].update(x=shoulder_x - shoulder_half_width * 0.8, y=shoulder_y + 0.45)
    pts[26].update(x=shoulder_x + shoulder_half_width * 0.8, y=shoulder_y + 0.45)
    pts[27].update(x=shoulder_x - shoulder_half_width * 0.8, y=shoulder_y + 0.65)
    pts[28].update(x=shoulder_x + shoulder_half_width * 0.8, y=shoulder_y + 0.65)
    return pts


# 五指相对掌心的方向（x 向右、y 向下，单位向量近似）与根部偏移
_FINGER_DIRS = [
    (-0.85, 0.35),   # thumb
    (-0.35, -0.80),  # index
    (0.0, -1.0),     # middle
    (0.35, -0.80),   # ring
    (0.75, -0.45),   # pinky
]


def make_hand(
    cx: float = 0.68,
    cy: float = 0.55,
    handedness: str = "Right",
    confidence: float = 0.95,
    open_hand: bool = True,
    scale: float = 0.07,
) -> dict:
    """构造 21 点手部关键点。掌心位于 (cx, cy)，wrist(0) 在掌心下方。"""
    landmarks: list[dict] = [{"x": cx, "y": round(cy + scale * 0.45, 5), "z": 0.0}]
    for dx, dy in _FINGER_DIRS:
        # 指根（MCP/CMC）位于掌心外缘
        for seg in range(4):
            if open_hand:
                # 指尖沿手指方向继续外伸（open 时指尖距掌心约 1.6×掌长）
                reach = 0.40 + 0.45 * (seg + 1)
                px, py = cx + dx * scale * reach, cy + dy * scale * reach
            else:
                # 握拳：四指蜷回掌心附近
                bx, by = cx + dx * scale * 0.40, cy + dy * scale * 0.40
                px = bx + (cx - bx) * 0.15 * seg
                py = by + (cy - by) * 0.15 * seg
            landmarks.append({"x": round(px, 5), "y": round(py, 5), "z": 0.0})
    assert len(landmarks) == 21
    for i, lm in enumerate(landmarks):
        lm["id"] = i
        lm["name"] = HAND_LANDMARK_NAMES[i]
    palm = palm_center_from_points(landmarks)
    return {
        "handedness": handedness,
        "confidence": confidence,
        "landmarks": landmarks,
        "palm_center": {k: round(v, 5) for k, v in palm.items()},
    }
