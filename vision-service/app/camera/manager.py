"""摄像头生命周期管理与采集线程（latest-frame 策略）。"""
from __future__ import annotations

import os
import threading
import time
from dataclasses import dataclass
from typing import Any

os.environ.setdefault("OPENCV_LOG_LEVEL", "ERROR")

import cv2  # noqa: E402

from app.camera.device_enum import list_camera_names  # noqa: E402
from app.diagnostics.errors import ErrorCode, ServiceError  # noqa: E402


@dataclass
class FramePacket:
    frame_id: int
    frame: Any  # numpy ndarray BGR
    capture_ts_ms: int
    capture_mono: float


class CameraManager:
    def __init__(self, camera_config: dict[str, Any], metrics: Any, logger: Any) -> None:
        self.cfg = camera_config
        self.metrics = metrics
        self.logger = logger
        self._lock = threading.RLock()
        self._cond = threading.Condition(self._lock)
        self._cap: Any = None
        self._thread: threading.Thread | None = None
        self._stop_event = threading.Event()
        self._latest: FramePacket | None = None
        self._frame_id = 0
        self._connected = False
        self._error: dict[str, Any] | None = None
        self._device_id: int | None = None
        self._width = 0
        self._height = 0
        self._requested_fps = 0
        self._mirror_preview = bool(self.cfg.get("mirror_preview", True))
        self._devices_cache: tuple[float, list[dict[str, Any]]] | None = None
        self._last_frame_mono: float | None = None
        self._capture_fps = 0.0

    # ---------- 设备枚举 ----------
    @staticmethod
    def _backend(name: str) -> int:
        if os.name == "nt" and name == "dshow":
            return cv2.CAP_DSHOW
        return cv2.CAP_ANY

    def list_devices(self, force: bool = False) -> list[dict[str, Any]]:
        """枚举摄像头设备。

        设备名来自系统 PnP 列表（带缓存），设备索引按枚举顺序 0..N-1。
        枚举阶段不使用 OpenCV 逐个探测：在 Windows 上打开 DSHOW 设备可能阻塞并占用 GIL，
        会拖慢事件循环；设备是否可用由 /v1/camera/start 打开设备时校验并返回标准错误。
        """
        with self._lock:
            running = self._connected
            running_id = self._device_id
            cached = self._devices_cache
        if not force and cached and (time.monotonic() - cached[0]) < 10.0:
            return cached[1]

        names = list_camera_names()
        devices: list[dict[str, Any]] = []
        if running:
            rid = running_id if running_id is not None else 0
            devices.append(
                {
                    "device_id": rid,
                    "name": names[rid] if rid < len(names) else f"Camera {rid}",
                    "available": True,
                    "in_use": True,
                }
            )
            for idx, name in enumerate(names):
                if idx != rid:
                    devices.append({"device_id": idx, "name": name, "available": True, "in_use": False})
        else:
            for idx, name in enumerate(names):
                devices.append({"device_id": idx, "name": name, "available": True, "in_use": False})
        with self._lock:
            self._devices_cache = (time.monotonic(), devices)
        return devices


    # ---------- 启动/停止 ----------
    def start(
        self,
        device_id: int | None = None,
        width: int | None = None,
        height: int | None = None,
        target_fps: int | None = None,
        mirror_preview: bool | None = None,
    ) -> dict[str, Any]:
        device_id = int(self.cfg.get("device_id", 0) if device_id is None else device_id)
        width = int(self.cfg.get("width", 1280) if width is None else width)
        height = int(self.cfg.get("height", 720) if height is None else height)
        target_fps = int(self.cfg.get("target_fps", 30) if target_fps is None else target_fps)
        mirror = bool(self.cfg.get("mirror_preview", True) if mirror_preview is None else mirror_preview)
        if device_id < 0:
            raise ServiceError(ErrorCode.INVALID_REQUEST, f"device_id 无效: {device_id}", http_status=400)

        self.stop()

        backend = self._backend(str(self.cfg.get("backend", "dshow")))
        self.logger.info("starting camera device=%s %sx%s @%s fps backend=%s", device_id, width, height, target_fps, backend)
        cap = None
        try:
            cap = cv2.VideoCapture(device_id, backend)
            if cap is None or not cap.isOpened():
                names = list_camera_names()
                if not names:
                    raise ServiceError(ErrorCode.CAMERA_NOT_FOUND, "未找到可用摄像头", http_status=404)
                if device_id >= len(names):
                    raise ServiceError(ErrorCode.CAMERA_NOT_FOUND, f"摄像头设备 {device_id} 不存在", http_status=404)
                raise ServiceError(
                    ErrorCode.CAMERA_BUSY,
                    f"摄像头 {device_id} 无法打开（可能被其他程序占用或权限被拒绝）",
                    http_status=409,
                )
            cap.set(cv2.CAP_PROP_FRAME_WIDTH, float(width))
            cap.set(cv2.CAP_PROP_FRAME_HEIGHT, float(height))
            cap.set(cv2.CAP_PROP_FPS, float(target_fps))
            try:
                cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
            except Exception:  # noqa: BLE001
                pass

            ok, frame = cap.read()
            if not ok or frame is None:
                cap.release()
                raise ServiceError(ErrorCode.CAMERA_START_FAILED, "摄像头已打开但无法读取画面", http_status=500)

            actual_h, actual_w = frame.shape[:2]
            # 低性能降级：请求分辨率未达成且配置了 fallback 时尝试降级
            fb_w = int(self.cfg.get("fallback_width", 640))
            fb_h = int(self.cfg.get("fallback_height", 480))
            if (actual_w, actual_h) != (width, height) and (width, height) != (fb_w, fb_h):
                self.logger.warning(
                    "camera returned %sx%s (requested %sx%s); trying fallback %sx%s",
                    actual_w, actual_h, width, height, fb_w, fb_h,
                )
                cap.set(cv2.CAP_PROP_FRAME_WIDTH, float(fb_w))
                cap.set(cv2.CAP_PROP_FRAME_HEIGHT, float(fb_h))
                ok2, frame2 = cap.read()
                if ok2 and frame2 is not None:
                    frame = frame2
                    actual_h, actual_w = frame.shape[:2]

            with self._lock:
                self._cap = cap
                self._stop_event = threading.Event()
                self._latest = FramePacket(self._frame_id, frame, int(time.time() * 1000), time.monotonic())
                self._connected = True
                self._error = None
                self._device_id = device_id
                self._width = actual_w
                self._height = actual_h
                self._requested_fps = target_fps
                self._mirror_preview = mirror
                self._last_frame_mono = time.monotonic()
                self._capture_fps = 0.0
                self._devices_cache = None
                self._thread = threading.Thread(target=self._capture_loop, args=(cap,), name="aab-camera", daemon=True)
                self._thread.start()
            self.metrics.reset_rate_windows()
            self.logger.info("camera started: device=%s actual=%sx%s", device_id, actual_w, actual_h)
            return self.status()
        except ServiceError:
            raise
        except Exception as exc:  # noqa: BLE001
            if cap is not None:
                try:
                    cap.release()
                except Exception:  # noqa: BLE001
                    pass
            raise ServiceError(ErrorCode.CAMERA_START_FAILED, f"摄像头启动异常: {exc}", http_status=500) from exc

    def _capture_loop(self, cap: Any) -> None:
        fails = 0
        fail_limit = max(3, int(self.cfg.get("read_fail_limit", 15)))
        last_ok = time.monotonic()
        try:
            while not self._stop_event.is_set():
                try:
                    ok, frame = cap.read()
                except Exception as exc:  # noqa: BLE001
                    self.logger.warning("camera read exception: %s", exc)
                    ok, frame = False, None
                if not ok or frame is None:
                    fails += 1
                    if fails >= fail_limit:
                        self._mark_disconnected("摄像头连续读取失败，连接可能已断开")
                        break
                    time.sleep(0.02)
                    continue
                fails = 0
                now_mono = time.monotonic()
                dt = now_mono - last_ok
                last_ok = now_mono
                with self._lock:
                    if self._stop_event.is_set():
                        break
                    self._frame_id += 1
                    self._latest = FramePacket(
                        frame_id=self._frame_id,
                        frame=frame,
                        capture_ts_ms=int(time.time() * 1000),
                        capture_mono=now_mono,
                    )
                    if dt > 0:
                        inst = 1.0 / dt
                        self._capture_fps = inst if self._capture_fps <= 0 else self._capture_fps * 0.9 + inst * 0.1
                    self._last_frame_mono = now_mono
                    self._cond.notify_all()
                self.metrics.on_frame_captured()
        finally:
            try:
                cap.release()
            except Exception:  # noqa: BLE001
                pass
            self.logger.info("camera capture thread exited")

    def _mark_disconnected(self, message: str) -> None:
        err = {
            "error_code": ErrorCode.CAMERA_DISCONNECTED,
            "message": message,
            "recovery_hint": "请检查摄像头连接后重新启动摄像头。",
        }
        with self._lock:
            self._connected = False
            self._error = err
            self._cap = None
            self._cond.notify_all()
        self.metrics.set_error(err)
        self.logger.error("camera disconnected: %s", message)

    def stop(self) -> None:
        with self._lock:
            thread = self._thread
            self._stop_event.set()
            self._cond.notify_all()
        if thread is not None and thread.is_alive() and thread is not threading.current_thread():
            thread.join(timeout=2.5)
        with self._lock:
            cap = self._cap
            self._cap = None
            self._thread = None
            self._connected = False
            self._latest = None
            self._capture_fps = 0.0
            self._devices_cache = None
        if cap is not None:
            try:
                cap.release()
            except Exception:  # noqa: BLE001
                pass
        self.logger.info("camera stopped")

    # ---------- 帧获取 ----------
    def wait_for_frame(self, after_frame_id: int, timeout: float = 0.5) -> FramePacket | None:
        deadline = time.monotonic() + timeout
        with self._cond:
            while True:
                if self._latest is not None and self._latest.frame_id > after_frame_id:
                    return self._latest
                if not self._connected and self._latest is None:
                    return None
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return None
                self._cond.wait(timeout=remaining)

    def latest_frame(self) -> FramePacket | None:
        with self._lock:
            return self._latest

    def current_frame_id(self) -> int:
        with self._lock:
            return self._frame_id

    @property
    def mirror_preview(self) -> bool:
        with self._lock:
            return self._mirror_preview

    @property
    def connected(self) -> bool:
        with self._lock:
            return self._connected

    def status(self) -> dict[str, Any]:
        with self._lock:
            last = self._last_frame_mono
            fps = round(self._capture_fps, 1) if self._connected else 0.0
            return {
                "connected": bool(self._connected),
                "device_id": self._device_id,
                "width": self._width,
                "height": self._height,
                "requested_fps": self._requested_fps,
                "fps": fps,
                "frame_id": self._frame_id,
                "mirror_preview": self._mirror_preview,
                "last_frame_age_ms": int((time.monotonic() - last) * 1000) if last and self._connected else None,
                "error": self._error,
            }
