"""One Euro Filter 与关键点平滑器（SPEC §3.3）。

参考：Casiez, Roussel, Vogel (CHI 2012) "1€ Filter"。
"""
from __future__ import annotations

import math
from typing import Any


def _alpha(cutoff: float, dt: float) -> float:
    cutoff = max(1e-6, float(cutoff))
    dt = max(1e-6, float(dt))
    tau = 1.0 / (2.0 * math.pi * cutoff)
    return 1.0 / (1.0 + tau / dt)


class _LowPass:
    def __init__(self) -> None:
        self.y: float | None = None

    def filter(self, x: float, alpha: float) -> float:
        if self.y is None:
            self.y = x
        else:
            self.y = alpha * x + (1.0 - alpha) * self.y
        return self.y

    def reset(self) -> None:
        self.y = None


class OneEuroFilter:
    def __init__(self, min_cutoff: float = 2.0, beta: float = 2.0, d_cutoff: float = 1.0) -> None:
        # 默认值按归一化坐标 [0,1] 调优（对应 config/motion.yaml 的 smoothing 段）
        self.min_cutoff = float(min_cutoff)
        self.beta = float(beta)
        self.d_cutoff = float(d_cutoff)
        self._x = _LowPass()
        self._dx = _LowPass()
        self._prev_raw: float | None = None
        self._last_t: float | None = None

    def reset(self) -> None:
        self._x.reset()
        self._dx.reset()
        self._prev_raw = None
        self._last_t = None

    def filter(self, x: float, t: float) -> float:
        if self._last_t is None:
            dt = 1.0 / 30.0
        else:
            dt = float(t) - self._last_t
            if dt <= 0:
                dt = 1.0 / 240.0
            elif dt > 0.5:
                # 长时间间隔：重置内部状态，避免陈旧数据拖尾
                self._x.reset()
                self._dx.reset()
                self._prev_raw = None
                dt = 1.0 / 30.0
        raw_dx = 0.0 if self._prev_raw is None else (x - self._prev_raw) / dt
        edx = self._dx.filter(raw_dx, _alpha(self.d_cutoff, dt))
        cutoff = self.min_cutoff + self.beta * abs(edx)
        x_hat = self._x.filter(x, _alpha(cutoff, dt))
        self._prev_raw = x
        self._last_t = float(t)
        return float(x_hat)


class LandmarkSmoother:
    """按关键点/坐标轴维护 One Euro 滤波器。"""

    def __init__(self, min_cutoff: float = 2.0, beta: float = 2.0, d_cutoff: float = 1.0) -> None:
        self.min_cutoff = float(min_cutoff)
        self.beta = float(beta)
        self.d_cutoff = float(d_cutoff)
        self._pose: dict[tuple[int, str], OneEuroFilter] = {}
        self._pose_world: dict[tuple[int, str], OneEuroFilter] = {}
        self._hands: dict[tuple[str, int, str], OneEuroFilter] = {}
        self._palm: dict[tuple[str, str], OneEuroFilter] = {}
        self._hand_last_t: dict[str, float] = {}

    def _new(self) -> OneEuroFilter:
        return OneEuroFilter(self.min_cutoff, self.beta, self.d_cutoff)

    def smooth_pose(self, points: list[dict[str, Any]], t: float) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for p in points:
            idx = int(p["id"])
            item = dict(p)
            for axis in ("x", "y", "z"):
                key = (idx, axis)
                f = self._pose.get(key)
                if f is None:
                    f = self._pose[key] = self._new()
                item[axis] = round(f.filter(float(p[axis]), t), 5)
            out.append(item)
        return out

    def smooth_pose_world(self, points: list[dict[str, Any]], t: float) -> list[dict[str, Any]]:
        """平滑米制 3D 世界坐标（与归一化 2D 坐标使用独立滤波状态）。"""
        out: list[dict[str, Any]] = []
        for p in points:
            idx = int(p["id"])
            item = dict(p)
            for axis in ("x", "y", "z"):
                key = (idx, axis)
                f = self._pose_world.get(key)
                if f is None:
                    f = self._pose_world[key] = OneEuroFilter(
                        self.min_cutoff, self.beta * 0.5, self.d_cutoff
                    )
                item[axis] = round(f.filter(float(p[axis]), t), 5)
            out.append(item)
        return out

    def smooth_hand(self, hand: dict[str, Any], t: float) -> dict[str, Any]:
        label = str(hand.get("handedness", "Right"))
        last_t = self._hand_last_t.get(label)
        if last_t is not None and t - last_t > 0.4:
            self.reset_hand(label)
        self._hand_last_t[label] = t
        out = dict(hand)
        landmarks: list[dict[str, Any]] = []
        for p in hand["landmarks"]:
            idx = int(p["id"])
            item = dict(p)
            for axis in ("x", "y", "z"):
                key = (label, idx, axis)
                f = self._hands.get(key)
                if f is None:
                    f = self._hands[key] = self._new()
                item[axis] = round(f.filter(float(p[axis]), t), 5)
            landmarks.append(item)
        out["landmarks"] = landmarks
        palm = dict(hand.get("palm_center", {}))
        for axis in ("x", "y", "z"):
            if axis in palm:
                key = (label, axis)
                f = self._palm.get(key)
                if f is None:
                    f = self._palm[key] = self._new()
                palm[axis] = round(f.filter(float(palm[axis]), t), 5)
        out["palm_center"] = palm
        return out

    def reset_hand(self, label: str) -> None:
        for key in [k for k in self._hands if k[0] == label]:
            self._hands.pop(key, None)
        for key in [k for k in self._palm if k[0] == label]:
            self._palm.pop(key, None)
        self._hand_last_t.pop(label, None)

    def reset_pose(self) -> None:
        self._pose.clear()
        self._pose_world.clear()

    def reset_all(self) -> None:
        self._pose.clear()
        self._pose_world.clear()
        self._hands.clear()
        self._palm.clear()
        self._hand_last_t.clear()
