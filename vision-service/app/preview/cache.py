"""预览 JPEG 缓存（最新一帧，线程安全）。"""
from __future__ import annotations

import threading
import time
from typing import Any


class PreviewCache:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._jpeg: bytes | None = None
        self.frame_id: int | None = None
        self.capture_ts_ms: int | None = None
        self.seq: int = 0
        self.updated_at: float | None = None

    def set(self, jpeg: bytes, frame_id: int, capture_ts_ms: int) -> None:
        with self._lock:
            self._jpeg = jpeg
            self.frame_id = int(frame_id)
            self.capture_ts_ms = int(capture_ts_ms)
            self.seq += 1
            self.updated_at = time.monotonic()

    def get(self) -> dict[str, Any] | None:
        with self._lock:
            if self._jpeg is None:
                return None
            return {
                "jpeg": self._jpeg,
                "frame_id": self.frame_id,
                "capture_ts_ms": self.capture_ts_ms,
                "seq": self.seq,
                "updated_at": self.updated_at,
            }

    def clear(self) -> None:
        with self._lock:
            self._jpeg = None
            self.frame_id = None
            self.capture_ts_ms = None
