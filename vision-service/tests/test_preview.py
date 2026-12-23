"""预览渲染与缓存测试。"""
from __future__ import annotations

import cv2
import numpy as np

from app.preview.cache import PreviewCache
from app.preview.renderer import PreviewRenderer
from tests.helpers import make_hand, make_pose


def _decode(jpeg: bytes):
    arr = np.frombuffer(jpeg, dtype=np.uint8)
    return cv2.imdecode(arr, cv2.IMREAD_COLOR)


def test_render_returns_valid_jpeg_with_skeleton():
    frame = np.full((360, 640, 3), 30, dtype=np.uint8)
    pose = make_pose()
    hand = make_hand()
    renderer = PreviewRenderer(jpeg_quality=80, max_width=480)
    jpeg = renderer.render(frame, pose, [hand], {"person_detected": True, "capture_fps": 29.5, "inference_ms": 20.0, "frame_id": 7}, mirror=False)
    assert jpeg[:2] == b"\xff\xd8"
    img = _decode(jpeg)
    assert img is not None
    assert img.shape[1] == 480
    assert img.shape[0] == 270
    # 骨架绘制应改变画面（非纯色）
    assert img.std() > 5


def test_render_mirror_and_no_person():
    frame = np.full((240, 320, 3), 30, dtype=np.uint8)
    frame[:, :160] = (200, 200, 200)
    renderer = PreviewRenderer(jpeg_quality=70, max_width=320)
    jpeg = renderer.render(frame, [], [], {"person_detected": False, "capture_fps": 0, "inference_ms": 0, "frame_id": 1}, mirror=True)
    img = _decode(jpeg)
    assert img is not None
    # 镜像后左半应为暗色（HUD 区域除外）
    assert img[120, 20].mean() < 80
    assert img[120, 300].mean() > 120


def test_render_handles_low_confidence_and_missing_points():
    frame = np.zeros((240, 320, 3), dtype=np.uint8)
    pose = make_pose(visibility=0.1)
    renderer = PreviewRenderer()
    jpeg = renderer.render(frame, pose, [], {"person_detected": True, "frame_id": 2}, mirror=False)
    assert jpeg[:2] == b"\xff\xd8"


def test_preview_cache_latest_wins():
    cache = PreviewCache()
    assert cache.get() is None
    cache.set(b"one", 1, 1000)
    cache.set(b"two", 2, 2000)
    item = cache.get()
    assert item["jpeg"] == b"two"
    assert item["frame_id"] == 2
    assert item["capture_ts_ms"] == 2000
    assert item["seq"] == 2
    cache.clear()
    assert cache.get() is None
