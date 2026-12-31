"""从平滑后的关键点提取动作特征（速度、肘角度、手掌张开度、锚点）。"""
from __future__ import annotations

from typing import Any

from app.features.kinematics import (
    arm_elbow_angle,
    arm_extension_ratio,
    clamp,
    elbow_angle_3d,
    hand_open_score,
    resolve_arm_side,
    speed_2d,
)
from app.landmarks.schema import (
    POSE_LEFT_ELBOW,
    POSE_LEFT_HIP,
    POSE_LEFT_SHOULDER,
    POSE_LEFT_WRIST,
    POSE_RIGHT_ELBOW,
    POSE_RIGHT_HIP,
    POSE_RIGHT_SHOULDER,
    POSE_RIGHT_WRIST,
)

_WORLD_ARM_INDICES = {
    "Left": (POSE_LEFT_SHOULDER, POSE_LEFT_ELBOW, POSE_LEFT_WRIST),
    "Right": (POSE_RIGHT_SHOULDER, POSE_RIGHT_ELBOW, POSE_RIGHT_WRIST),
}

KEY_VISIBILITY_INDICES = (11, 12, 13, 14, 15, 16, 23, 24)


def _finite(value: Any, default: float = 0.0) -> float:
    try:
        f = float(value)
    except (TypeError, ValueError):
        return default
    if f != f or f in (float("inf"), float("-inf")):
        return default
    return f


class FeatureExtractor:
    """有状态特征提取器（每个视觉服务实例一个，仅由 pipeline 线程访问）。"""

    def __init__(self, motion_config: dict[str, Any] | None = None) -> None:
        cfg = motion_config or {}
        tracking = cfg.get("tracking", {})
        features_cfg = cfg.get("features", {})
        self.dominant_hand = str(cfg.get("dominant_hand", "Right"))
        if self.dominant_hand not in ("Left", "Right"):
            self.dominant_hand = "Right"
        self.velocity_ema = clamp(_finite(features_cfg.get("velocity_ema", 0.55), 0.55), 0.0, 0.95)
        self.fallback_scale = clamp(_finite(tracking.get("pose_fallback_confidence_scale", 0.6), 0.6), 0.0, 1.0)
        self.fallback_min_visibility = clamp(_finite(tracking.get("pose_fallback_min_visibility", 0.35), 0.35), 0.0, 1.0)
        self._prev: dict[str, dict[str, Any]] = {}
        self._vel: dict[str, tuple[float, float]] = {}
        self._prev_t: float | None = None

    def reset(self) -> None:
        self._prev.clear()
        self._vel.clear()
        self._prev_t = None

    def _update_velocity(self, key: str, curr: dict[str, Any], dt: float) -> tuple[float, float]:
        prev = self._prev.get(key)
        raw_vx, raw_vy = speed_2d(prev, curr, dt)
        old = self._vel.get(key, (0.0, 0.0))
        a = self.velocity_ema
        vx = raw_vx if prev is None else (a * old[0] + (1.0 - a) * raw_vx)
        vy = raw_vy if prev is None else (a * old[1] + (1.0 - a) * raw_vy)
        self._vel[key] = (vx, vy)
        return round(vx, 4), round(vy, 4)

    def extract(
        self,
        pose_points: list[dict[str, Any]],
        hands: list[dict[str, Any]],
        timestamp_s: float,
        pose_detected: bool = True,
        dominant_hand: str | None = None,
        pose_world: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        dominant = dominant_hand or self.dominant_hand
        if dominant not in ("Left", "Right"):
            dominant = "Right"

        if self._prev_t is None:
            dt = 1.0 / 30.0
        else:
            dt = timestamp_s - self._prev_t
            if dt <= 0 or dt > 0.5:
                self._prev.clear()
                self._vel.clear()
                dt = 1.0 / 30.0
        self._prev_t = timestamp_s

        pose_confidence = 0.0
        if pose_detected and len(pose_points) >= 33:
            vis = [_finite(pose_points[i].get("visibility")) for i in KEY_VISIBILITY_INDICES]
            pose_confidence = round(sum(vis) / float(len(vis)), 4)

        hands_features: dict[str, dict[str, Any]] = {}
        hand_by_label = {h["handedness"]: h for h in hands if h.get("handedness") in ("Left", "Right")}

        # 米制 3D 世界坐标：肘角、手臂伸展度、手腕相对髋中点高度（y 轴向下为正）
        world_ok = bool(pose_world) and len(pose_world) >= 33
        world_feats: dict[str, dict[str, Any]] = {}
        if world_ok:
            hip_mid_y = (
                _finite(pose_world[POSE_LEFT_HIP].get("y")) + _finite(pose_world[POSE_RIGHT_HIP].get("y"))
            ) * 0.5
            for label, (si, ei, wi) in _WORLD_ARM_INDICES.items():
                sh, el, wr = pose_world[si], pose_world[ei], pose_world[wi]
                world_feats[label] = {
                    "elbow_angle_3d_deg": elbow_angle_3d(sh, el, wr),
                    "arm_extension": arm_extension_ratio(sh, el, wr),
                    "wrist_height_m": round(hip_mid_y - _finite(wr.get("y")), 4),
                    "wrist_world": [
                        round(_finite(wr.get("x")), 4),
                        round(_finite(wr.get("y")), 4),
                        round(_finite(wr.get("z")), 4),
                    ],
                }

        for label in ("Left", "Right"):
            hand = hand_by_label.get(label)
            if hand is not None:
                wrist = dict(hand["landmarks"][0])
                palm = dict(hand["palm_center"])
                side = resolve_arm_side(pose_points, wrist) if pose_detected else ("left" if label == "Left" else "right")
                elbow = arm_elbow_angle(pose_points, side) if pose_detected else 0.0
                wv = self._update_velocity(f"{label}:wrist", wrist, dt)
                pv = self._update_velocity(f"{label}:palm", palm, dt)
                self._prev[f"{label}:wrist"] = wrist
                self._prev[f"{label}:palm"] = palm
                hands_features[label] = {
                    "source": "hand",
                    "confidence": round(_finite(hand.get("confidence")), 4),
                    "wrist": {"x": wrist["x"], "y": wrist["y"], "z": wrist.get("z", 0.0)},
                    "anchor": {
                        "x": round(_finite(palm.get("x")), 5),
                        "y": round(_finite(palm.get("y")), 5),
                        "z": round(_finite(palm.get("z")), 5),
                        "source": "palm_center",
                    },
                    "wrist_velocity_2d": [wv[0], wv[1]],
                    "palm_velocity_2d": [pv[0], pv[1]],
                    "elbow_angle_deg": elbow,
                    "hand_open_score": hand_open_score(hand["landmarks"]),
                }
                if label in world_feats:
                    hands_features[label].update(world_feats[label])
                continue

            # Pose 手腕回退（降低置信度，供客户端决定是否允许触发动作）
            pose_idx = POSE_LEFT_WRIST if label == "Left" else POSE_RIGHT_WRIST
            if pose_detected and len(pose_points) > pose_idx:
                wrist = dict(pose_points[pose_idx])
                visibility = _finite(wrist.get("visibility"))
                if visibility >= self.fallback_min_visibility:
                    side = "left" if label == "Left" else "right"
                    elbow = arm_elbow_angle(pose_points, side)
                    wv = self._update_velocity(f"{label}:pose_wrist", wrist, dt)
                    self._prev[f"{label}:pose_wrist"] = wrist
                    hands_features[label] = {
                        "source": "pose_wrist_fallback",
                        "confidence": round(visibility * self.fallback_scale, 4),
                        "wrist": {"x": wrist["x"], "y": wrist["y"], "z": wrist.get("z", 0.0)},
                        "anchor": {
                            "x": round(_finite(wrist.get("x")), 5),
                            "y": round(_finite(wrist.get("y")), 5),
                            "z": round(_finite(wrist.get("z")), 5),
                            "source": "pose_wrist_fallback",
                        },
                        "wrist_velocity_2d": [wv[0], wv[1]],
                        "palm_velocity_2d": [wv[0], wv[1]],
                        "elbow_angle_deg": elbow,
                        "hand_open_score": 0.0,
                    }
                    if label in world_feats:
                        hands_features[label].update(world_feats[label])

        dom = hands_features.get(dominant)
        if dom is not None:
            features: dict[str, Any] = {
                "dominant_hand": dominant,
                "dominant_source": dom["source"],
                "wrist_velocity_2d": list(dom["wrist_velocity_2d"]),
                "palm_velocity_2d": list(dom["palm_velocity_2d"]),
                "elbow_angle_deg": dom["elbow_angle_deg"],
                "hand_open_score": dom["hand_open_score"],
                "hand_confidence": dom["confidence"],
                "pose_confidence": pose_confidence,
                "anchor_2d": dict(dom["anchor"]),
                "wrist_2d": dict(dom["wrist"]),
                "world_available": bool(world_ok and dom.get("wrist_world") is not None),
                "elbow_angle_3d_deg": dom.get("elbow_angle_3d_deg", 0.0),
                "arm_extension": dom.get("arm_extension", 0.0),
                "wrist_height_m": dom.get("wrist_height_m", 0.0),
                "wrist_world": dom.get("wrist_world"),
            }
        else:
            features = {
                "dominant_hand": dominant,
                "dominant_source": "none",
                "wrist_velocity_2d": [0.0, 0.0],
                "palm_velocity_2d": [0.0, 0.0],
                "elbow_angle_deg": 0.0,
                "hand_open_score": 0.0,
                "hand_confidence": 0.0,
                "pose_confidence": pose_confidence,
                "anchor_2d": None,
                "wrist_2d": None,
                "world_available": world_ok,
                "elbow_angle_3d_deg": 0.0,
                "arm_extension": 0.0,
                "wrist_height_m": 0.0,
                "wrist_world": None,
            }
        features["hands"] = hands_features
        return features
