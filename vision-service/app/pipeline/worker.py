"""视觉推理流水线：摄像头帧 → MediaPipe Pose/Hand（并行）→ 平滑 → 特征 → 预览/WS 广播。"""
from __future__ import annotations

import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import cv2
import numpy as np

from app.config.settings import resolve_model_path
from app.diagnostics.errors import ErrorCode, error_payload
from app.features.extractor import FeatureExtractor
from app.landmarks.mirror import apply_output_mirror, mirror_world_points
from app.landmarks.schema import (
    build_hands_message,
    build_pose_message,
    hands_from_raw,
    pose_landmarks_from_raw,
    pose_world_from_raw,
)
from app.landmarks.smoother import LandmarkSmoother
from app.preview.renderer import PreviewRenderer

SCHEMA_VERSION = "2.0"


class VisionPipeline:
    def __init__(self, configs: dict[str, Any], camera: Any, metrics: Any, preview_cache: Any, hub: Any, logger: Any) -> None:
        self.configs = configs
        self.vision_cfg = configs["vision"]
        self.motion_cfg = configs["motion"]
        self.camera = camera
        self.metrics = metrics
        self.preview_cache = preview_cache
        self.hub = hub
        self.logger = logger

        models_cfg = self.vision_cfg["models"]
        self._pose_variant = str(models_cfg.get("pose_variant", "lite"))
        self._pose_path = resolve_model_path(
            models_cfg.get("pose_model_path") if self._pose_variant == "lite" else models_cfg.get("pose_full_model_path")
        )
        self._hand_path = resolve_model_path(models_cfg.get("hand_model_path", "models/hand_landmarker.task"))
        self._enable_hand = bool(models_cfg.get("enable_hand", True))
        self._hand_interval = max(1, int(models_cfg.get("hand_inference_interval", 1)))
        self._parallel = bool(self.vision_cfg.get("pipeline", {}).get("parallel_inference", True))
        self._smoother_reset_ms = float(self.vision_cfg.get("pipeline", {}).get("smoother_reset_ms", 500))

        stream_cfg = self.vision_cfg["stream"]
        self._preview_fps = max(1, int(stream_cfg.get("preview_fps", 12)))
        self._renderer = PreviewRenderer(
            jpeg_quality=int(stream_cfg.get("preview_jpeg_quality", 75)),
            max_width=int(stream_cfg.get("preview_max_width", 960)),
        )

        smoothing_cfg = self.motion_cfg.get("smoothing", {})
        self._smoother = LandmarkSmoother(
            min_cutoff=float(smoothing_cfg.get("min_cutoff", 1.0)),
            beta=float(smoothing_cfg.get("beta", 0.03)),
            d_cutoff=float(smoothing_cfg.get("d_cutoff", 1.0)),
        )
        self._extractor = FeatureExtractor(self.motion_cfg)

        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._preview_thread: threading.Thread | None = None
        self._preview_lock = threading.Lock()
        self._preview_cond = threading.Condition(self._preview_lock)
        self._pending_preview: dict[str, Any] | None = None
        self._executor: ThreadPoolExecutor | None = None
        self._pose = None
        self._hand = None
        self._models_loaded = False
        self._pose_loaded = False
        self._hand_loaded = False
        self._models_error: dict[str, Any] | None = None
        self._start_mono = time.monotonic()
        self._last_mp_ts = 0
        self._last_frame_id = 0
        self._last_preview_mono = 0.0
        self._last_health_mono = 0.0
        self._last_person_mono: float | None = None
        self._last_hands: list[dict[str, Any]] = []
        self._frame_counter = 0
        self._status = "starting"

    # ---------- 生命周期 ----------
    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._thread = threading.Thread(target=self._run, name="aab-pipeline", daemon=True)
        self._thread.start()
        self._preview_thread = threading.Thread(target=self._preview_loop, name="aab-preview", daemon=True)
        self._preview_thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        with self._preview_cond:
            self._pending_preview = None
            self._preview_cond.notify_all()
        thread = self._thread
        if thread is not None and thread.is_alive():
            thread.join(timeout=3.0)
        self._thread = None
        preview_thread = self._preview_thread
        if preview_thread is not None and preview_thread.is_alive():
            preview_thread.join(timeout=2.0)
        self._preview_thread = None
        if self._executor is not None:
            self._executor.shutdown(wait=False, cancel_futures=True)
            self._executor = None
        for landmarker in (self._pose, self._hand):
            try:
                if landmarker is not None:
                    landmarker.close()
            except Exception:  # noqa: BLE001
                pass
        self._pose = None
        self._hand = None
        self._models_loaded = False

    @property
    def running(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    def models_info(self) -> dict[str, Any]:
        return {
            "pose_loaded": self._pose_loaded,
            "hand_loaded": self._hand_loaded,
            "pose_variant": self._pose_variant,
            "pose_model": self._pose_path.name,
            "hand_model": self._hand_path.name,
            "error": self._models_error,
        }

    # ---------- 模型加载 ----------
    def _load_models(self) -> bool:
        import mediapipe as mp
        from mediapipe.tasks import python as mp_python
        from mediapipe.tasks.python import vision as mp_vision

        self._mp = mp
        models_cfg = self.vision_cfg["models"]
        errors: list[str] = []
        base_options_cls = mp.tasks.BaseOptions
        pose_loaded = False
        hand_loaded = False

        if not self._pose_path.exists():
            errors.append(f"Pose 模型文件不存在: {self._pose_path}")
        else:
            try:
                opts = mp_vision.PoseLandmarkerOptions(
                    base_options=base_options_cls(model_asset_path=str(self._pose_path)),
                    running_mode=mp_vision.RunningMode.VIDEO,
                    num_poses=1,
                    min_pose_detection_confidence=float(models_cfg.get("min_pose_detection_confidence", 0.5)),
                    min_pose_presence_confidence=float(models_cfg.get("min_pose_presence_confidence", 0.5)),
                    min_tracking_confidence=float(models_cfg.get("min_tracking_confidence", 0.5)),
                )
                self._pose = mp_vision.PoseLandmarker.create_from_options(opts)
                pose_loaded = True
            except Exception as exc:  # noqa: BLE001
                errors.append(f"Pose 模型加载失败: {exc}")

        if self._enable_hand:
            if not self._hand_path.exists():
                errors.append(f"Hand 模型文件不存在: {self._hand_path}")
            else:
                try:
                    opts = mp_vision.HandLandmarkerOptions(
                        base_options=base_options_cls(model_asset_path=str(self._hand_path)),
                        running_mode=mp_vision.RunningMode.VIDEO,
                        num_hands=int(models_cfg.get("num_hands", 2)),
                        min_hand_detection_confidence=float(models_cfg.get("min_hand_detection_confidence", 0.5)),
                        min_hand_presence_confidence=float(models_cfg.get("min_hand_presence_confidence", 0.5)),
                        min_tracking_confidence=float(models_cfg.get("min_tracking_confidence", 0.5)),
                    )
                    self._hand = mp_vision.HandLandmarker.create_from_options(opts)
                    hand_loaded = True
                except Exception as exc:  # noqa: BLE001
                    errors.append(f"Hand 模型加载失败: {exc}")

        # 两个模型都尝试完成后再一次性发布状态，避免健康检查读到中间态
        self._pose_loaded = pose_loaded
        self._hand_loaded = hand_loaded

        if errors:
            self._models_error = error_payload(ErrorCode.MODEL_LOAD_FAILED, "; ".join(errors))
            self.metrics.set_error(self._models_error)
            self.logger.error("model load failed: %s", "; ".join(errors))
        self._models_loaded = self._pose_loaded
        self.logger.info(
            "models loaded: pose=%s (%s) hand=%s", self._pose_loaded, self._pose_path.name, self._hand_loaded
        )
        return self._models_loaded

    # ---------- 主循环 ----------
    def _run(self) -> None:
        self._status = "loading"
        try:
            self._load_models()
        except Exception as exc:  # noqa: BLE001
            self._models_error = error_payload(ErrorCode.MODEL_LOAD_FAILED, f"模型初始化异常: {exc}")
            self.metrics.set_error(self._models_error)
            self.logger.exception("model init crashed")
        self._status = "running" if self._models_loaded else "degraded"
        if self._parallel:
            self._executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="aab-infer")
        self._broadcast_health()

        while not self._stop_event.is_set():
            packet = self.camera.wait_for_frame(self._last_frame_id, timeout=0.2)
            now = time.monotonic()
            if packet is None:
                if now - self._last_health_mono >= 1.0:
                    self._broadcast_health()
                continue
            self._last_frame_id = packet.frame_id
            self._frame_counter += 1
            try:
                if self._models_loaded:
                    self._process_frame(packet)
                else:
                    self._process_frame_without_models(packet)
            except Exception as exc:  # noqa: BLE001
                self.logger.exception("pipeline frame error: %s", exc)
                self.metrics.set_error(error_payload(ErrorCode.INTERNAL_ERROR, f"推理异常: {exc}"))
                time.sleep(0.05)
                continue
            if now - self._last_health_mono >= 1.0:
                self._broadcast_health()

    def _preview_loop(self) -> None:
        """独立预览线程：只渲染最新待处理帧，避免 JPEG 编码阻塞推理主循环。"""
        while not self._stop_event.is_set():
            with self._preview_cond:
                while self._pending_preview is None and not self._stop_event.is_set():
                    self._preview_cond.wait(timeout=0.2)
                pending = self._pending_preview
                self._pending_preview = None
            if pending is None:
                continue
            try:
                jpeg = self._renderer.render(
                    pending["frame"], pending["pose"], pending["hands"], pending["info"], mirror=pending["mirror"]
                )
                self.preview_cache.set(jpeg, pending["frame_id"], pending["capture_ts_ms"])
                self.metrics.on_preview(pending["frame_id"])
            except Exception as exc:  # noqa: BLE001
                self.logger.warning("preview render failed: %s", exc)

    def _schedule_preview(
        self, packet: Any, pose_out: list[dict[str, Any]], hands_out: list[dict[str, Any]],
        person_detected: bool, capture_fps: float, inference_ms: float,
    ) -> None:
        now_mono = time.monotonic()
        if now_mono - self._last_preview_mono < 1.0 / self._preview_fps:
            return
        self._last_preview_mono = now_mono
        with self._preview_cond:
            self._pending_preview = {
                "frame": packet.frame,
                "pose": pose_out,
                "hands": hands_out,
                "mirror": self.camera.mirror_preview,
                "frame_id": packet.frame_id,
                "capture_ts_ms": packet.capture_ts_ms,
                "info": {
                    "person_detected": person_detected,
                    "capture_fps": capture_fps,
                    "inference_ms": inference_ms,
                    "frame_id": packet.frame_id,
                },
            }
            self._preview_cond.notify_all()

    def _process_frame_without_models(self, packet: Any) -> None:
        self._schedule_preview(packet, [], [], False, 0.0, 0.0)
        self.metrics.on_frame_processed(packet.frame_id, 0.0, None, None, int(time.time() * 1000))

    def _infer(self, mp_img: Any, mp_ts: int, do_hand: bool) -> tuple[Any, Any, float, float | None]:
        pose_ms = 0.0
        hand_ms: float | None = None
        pose_result = None
        hand_result = None

        def run_pose() -> tuple[Any, float]:
            t0 = time.perf_counter()
            res = self._pose.detect_for_video(mp_img, mp_ts)
            return res, (time.perf_counter() - t0) * 1000.0

        def run_hand() -> tuple[Any, float]:
            t0 = time.perf_counter()
            res = self._hand.detect_for_video(mp_img, mp_ts)
            return res, (time.perf_counter() - t0) * 1000.0

        if do_hand and self._parallel and self._executor is not None:
            f_pose = self._executor.submit(run_pose)
            f_hand = self._executor.submit(run_hand)
            pose_result, pose_ms = f_pose.result()
            hand_result, hand_ms = f_hand.result()
        elif do_hand:
            pose_result, pose_ms = run_pose()
            hand_result, hand_ms = run_hand()
        else:
            pose_result, pose_ms = run_pose()
        return pose_result, hand_result, pose_ms, hand_ms

    def _process_frame(self, packet: Any) -> None:
        t_loop0 = time.perf_counter()
        mp = self._mp
        rgb = cv2.cvtColor(packet.frame, cv2.COLOR_BGR2RGB)
        mp_img = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)

        mp_ts = int((packet.capture_mono - self._start_mono) * 1000.0)
        if mp_ts <= self._last_mp_ts:
            mp_ts = self._last_mp_ts + 1
        self._last_mp_ts = mp_ts

        do_hand = bool(self._hand_loaded and (self._frame_counter % self._hand_interval == 0))
        pose_result, hand_result, pose_ms, hand_ms = self._infer(mp_img, mp_ts, do_hand)

        # 解析 Pose
        pose_raw = None
        if pose_result is not None and getattr(pose_result, "pose_landmarks", None):
            pose_raw = pose_result.pose_landmarks[0]
        person_detected = pose_raw is not None
        pose_world_points: list[dict[str, Any]] = []
        if person_detected:
            pose_points = pose_landmarks_from_raw(pose_raw, mirror=False)
            world_raw = getattr(pose_result, "pose_world_landmarks", None)
            if world_raw:
                pose_world_points = pose_world_from_raw(world_raw[0], mirror=False)
        else:
            pose_points = []

        # 解析 Hand（仅在本次推理了手部时更新；跳过帧沿用上次结果）
        if do_hand:
            if hand_result is not None and getattr(hand_result, "hand_landmarks", None):
                hands_raw = hands_from_raw(
                    hand_result.hand_landmarks,
                    getattr(hand_result, "handedness", None) or [],
                    mirror=False,
                    swap_handedness=True,
                    raw_hand_world_landmarks=getattr(hand_result, "hand_world_landmarks", None) or None,
                )
            else:
                hands_raw = []
            self._last_hands = hands_raw
        else:
            hands_raw = self._last_hands

        t_s = packet.capture_mono
        if person_detected:
            self._last_person_mono = t_s
            pose_s = self._smoother.smooth_pose(pose_points, t_s)
            pose_world_s = self._smoother.smooth_pose_world(pose_world_points, t_s) if pose_world_points else []
            hands_s = [self._smoother.smooth_hand(h, t_s) for h in hands_raw]
        else:
            if self._last_person_mono is not None and (t_s - self._last_person_mono) * 1000.0 > self._smoother_reset_ms:
                self._smoother.reset_all()
                self._last_hands = []
            pose_s = []
            pose_world_s = []
            hands_s = []

        features = self._extractor.extract(
            pose_s, hands_s, t_s, pose_detected=person_detected,
            pose_world=pose_world_s if pose_world_s else None,
        )
        pose_out, hands_out, features_out = apply_output_mirror(pose_s, hands_s, features, self.camera.mirror_preview)
        pose_world_out = (
            mirror_world_points(pose_world_s) if (self.camera.mirror_preview and pose_world_s) else pose_world_s
        )

        pose_conf = float(features.get("pose_confidence", 0.0))
        left_hand = next((h for h in hands_out if h.get("handedness") == "Left"), None)
        right_hand = next((h for h in hands_out if h.get("handedness") == "Right"), None)
        image = {
            "width": int(packet.frame.shape[1]),
            "height": int(packet.frame.shape[0]),
            "mirrored": bool(self.camera.mirror_preview),
        }

        inference_ms = (time.perf_counter() - t_loop0) * 1000.0
        metrics_snapshot = self.metrics.snapshot()
        capture_fps = float(self.camera.status().get("fps", 0.0))

        # 预览（与关键点同一帧；由独立线程渲染，不阻塞推理）
        self._schedule_preview(packet, pose_out, hands_out, person_detected, capture_fps, inference_ms)

        self.metrics.on_frame_processed(
            packet.frame_id, inference_ms, pose_ms, hand_ms, int(time.time() * 1000)
        )

        message: dict[str, Any] = {
            "schema_version": SCHEMA_VERSION,
            "type": "landmarks",
            "simulated": False,
            "frame_id": int(packet.frame_id),
            "capture_timestamp_ms": int(packet.capture_ts_ms),
            "image": image,
            "tracking": {
                "person_detected": bool(person_detected),
                "pose_confidence": round(pose_conf, 4),
                "left_hand_detected": left_hand is not None,
                "right_hand_detected": right_hand is not None,
                "left_hand_confidence": round(float(left_hand.get("confidence", 0.0)), 4) if left_hand else 0.0,
                "right_hand_confidence": round(float(right_hand.get("confidence", 0.0)), 4) if right_hand else 0.0,
            },
            "pose_landmarks": build_pose_message(pose_out) if person_detected else [],
            "pose_world_landmarks": pose_world_out if person_detected else [],
            "hands": build_hands_message(hands_out),
            "features": features_out,
            "metrics": {
                "capture_fps": capture_fps,
                "inference_ms": round(inference_ms, 2),
                "pose_ms": round(pose_ms, 2),
                "hand_ms": round(hand_ms, 2) if hand_ms is not None else None,
                "landmark_hz": float(metrics_snapshot.get("landmark_hz", 0.0)),
                "dropped_frames": int(metrics_snapshot.get("dropped_frames", 0)),
                "hand_inferred": bool(do_hand),
            },
        }
        text = json.dumps(message, separators=(",", ":"), ensure_ascii=False)
        if self.hub is not None:
            self.hub.publish_threadsafe(text)

    # ---------- 健康状态 ----------
    def health_snapshot(self) -> dict[str, Any]:
        camera_status = self.camera.status()
        errors: list[dict[str, Any]] = []
        for w in self.configs.get("_warnings", []):
            errors.append(w)
        if self._models_error:
            errors.append(self._models_error)
        if camera_status.get("error"):
            errors.append(camera_status["error"])
        if errors:
            status = "degraded" if camera_status.get("connected") else "error"
        else:
            status = "running"
        return {
            "schema_version": SCHEMA_VERSION,
            "type": "health",
            "status": status,
            "camera": camera_status,
            "models": self.models_info(),
            "errors": errors,
            "pipeline": {
                "running": self.running,
                "landmark_hz": float(self.metrics.snapshot().get("landmark_hz", 0.0)),
                "preview_fps": float(self.metrics.snapshot().get("preview_fps", 0.0)),
                "last_frame_id": self._last_frame_id,
            },
            "metrics": self.metrics.snapshot(),
            "timestamp_ms": int(time.time() * 1000),
        }

    def _broadcast_health(self) -> None:
        self._last_health_mono = time.monotonic()
        if self.hub is None:
            return
        try:
            payload = self.health_snapshot()
            self.hub.publish_threadsafe(json.dumps(payload, separators=(",", ":"), ensure_ascii=False))
        except Exception as exc:  # noqa: BLE001
            self.logger.warning("health broadcast failed: %s", exc)
