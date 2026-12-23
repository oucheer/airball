"""线程安全的运行指标收集（滑动窗口 FPS、推理耗时 EMA、计数）。"""
from __future__ import annotations

import threading
import time
from collections import deque


class _RateWindow:
    """基于时间戳窗口的速率统计。"""

    def __init__(self, window_sec: float) -> None:
        self.window = float(window_sec)
        self._stamps: deque[float] = deque()

    def add(self, now: float | None = None) -> None:
        now = time.monotonic() if now is None else now
        self._stamps.append(now)
        cutoff = now - self.window
        while self._stamps and self._stamps[0] < cutoff:
            self._stamps.popleft()

    def rate(self, now: float | None = None) -> float:
        now = time.monotonic() if now is None else now
        cutoff = now - self.window
        while self._stamps and self._stamps[0] < cutoff:
            self._stamps.popleft()
        if len(self._stamps) < 2:
            return 0.0
        span = now - self._stamps[0]
        if span <= 0:
            return 0.0
        return round((len(self._stamps) - 1) / span, 1)

    def clear(self) -> None:
        self._stamps.clear()


class Metrics:
    def __init__(self, window_sec: float = 10.0) -> None:
        self._lock = threading.Lock()
        self.window_sec = float(window_sec)
        self._capture = _RateWindow(self.window_sec)
        self._landmark = _RateWindow(self.window_sec)
        self._preview = _RateWindow(self.window_sec)
        self.started_at = time.time()
        self.frames_captured = 0
        self.frames_processed = 0
        self.dropped_frames = 0
        self.pose_inferences = 0
        self.hand_inferences = 0
        self.preview_frames = 0
        self.ws_messages_sent = 0
        self.inference_ms_ema: float | None = None
        self.pose_ms_ema: float | None = None
        self.hand_ms_ema: float | None = None
        self.last_inference_ms: float | None = None
        self.last_pose_ms: float | None = None
        self.last_hand_ms: float | None = None
        self.last_landmark_ts_ms: int | None = None
        self.last_preview_frame_id: int | None = None
        self.last_frame_id: int | None = None
        self.last_error: dict | None = None

    @staticmethod
    def _ema(prev: float | None, value: float, alpha: float = 0.2) -> float:
        if prev is None:
            return float(value)
        return round(prev * (1 - alpha) + float(value) * alpha, 2)

    def on_frame_captured(self) -> None:
        with self._lock:
            self.frames_captured += 1
            self._capture.add()

    def on_frame_processed(self, frame_id: int, inference_ms: float, pose_ms: float | None, hand_ms: float | None,
                           ts_ms: int | None = None) -> None:
        with self._lock:
            self.frames_processed += 1
            self.last_frame_id = frame_id
            self.dropped_frames = max(0, self.frames_captured - self.frames_processed)
            self.pose_inferences += 1
            if hand_ms is not None:
                self.hand_inferences += 1
            self.last_inference_ms = round(inference_ms, 2)
            self.inference_ms_ema = self._ema(self.inference_ms_ema, inference_ms)
            if pose_ms is not None:
                self.last_pose_ms = round(pose_ms, 2)
                self.pose_ms_ema = self._ema(self.pose_ms_ema, pose_ms)
            if hand_ms is not None:
                self.last_hand_ms = round(hand_ms, 2)
                self.hand_ms_ema = self._ema(self.hand_ms_ema, hand_ms)
            self._landmark.add()
            self.last_landmark_ts_ms = ts_ms

    def on_preview(self, frame_id: int) -> None:
        with self._lock:
            self.preview_frames += 1
            self._preview.add()
            self.last_preview_frame_id = frame_id

    def on_ws_sent(self, count: int = 1) -> None:
        with self._lock:
            self.ws_messages_sent += count

    def set_error(self, payload: dict | None) -> None:
        with self._lock:
            self.last_error = payload

    def reset_rate_windows(self) -> None:
        with self._lock:
            self._capture.clear()
            self._landmark.clear()
            self._preview.clear()
            self.inference_ms_ema = None
            self.pose_ms_ema = None
            self.hand_ms_ema = None

    def snapshot(self) -> dict:
        with self._lock:
            return {
                "capture_fps": self._capture.rate(),
                "landmark_hz": self._landmark.rate(),
                "preview_fps": self._preview.rate(),
                "inference_ms": self.inference_ms_ema,
                "last_inference_ms": self.last_inference_ms,
                "pose_ms": self.pose_ms_ema,
                "last_pose_ms": self.last_pose_ms,
                "hand_ms": self.hand_ms_ema,
                "last_hand_ms": self.last_hand_ms,
                "frames_captured": self.frames_captured,
                "frames_processed": self.frames_processed,
                "dropped_frames": self.dropped_frames,
                "preview_frames": self.preview_frames,
                "ws_messages_sent": self.ws_messages_sent,
                "last_frame_id": self.last_frame_id,
                "last_preview_frame_id": self.last_preview_frame_id,
                "last_landmark_ts_ms": self.last_landmark_ts_ms,
                "uptime_sec": round(time.time() - self.started_at, 1),
            }
