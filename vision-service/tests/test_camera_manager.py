"""摄像头管理测试（使用假采集设备）。"""
from __future__ import annotations

import copy
import logging
import time

import pytest

from app.camera.manager import CameraManager
from app.config.settings import DEFAULTS
from app.diagnostics.errors import ErrorCode, ServiceError
from app.diagnostics.metrics import Metrics


def _make_manager(overrides=None):
    cfg = copy.deepcopy(DEFAULTS["vision"]["camera"])
    if overrides:
        cfg.update(overrides)
    return CameraManager(cfg, Metrics(), logging.getLogger("aab.test"))


def test_list_devices_returns_names(fake_capture):
    fake_capture.config["available"] = {0}
    cam = _make_manager()
    devices = cam.list_devices(force=True)
    assert devices == [{"device_id": 0, "name": "Fake Camera", "available": True, "in_use": False}]


def test_list_devices_no_camera(fake_capture, monkeypatch):
    fake_capture.config["available"] = set()
    import app.camera.manager as manager_mod

    monkeypatch.setattr(manager_mod, "list_camera_names", lambda: [])
    cam = _make_manager()
    assert cam.list_devices(force=True) == []


def test_start_returns_status_and_frames(fake_capture):
    fake_capture.config["available"] = {0}
    cam = _make_manager()
    status = cam.start(device_id=0, width=640, height=480, target_fps=30, mirror_preview=True)
    try:
        assert status["connected"] is True
        assert status["width"] == 640 and status["height"] == 480
        assert status["mirror_preview"] is True
        packet = cam.wait_for_frame(0, timeout=2.0)
        assert packet is not None
        assert packet.frame.shape == (480, 640, 3)
        assert packet.frame_id >= 1
        packet2 = cam.wait_for_frame(packet.frame_id, timeout=2.0)
        assert packet2 is not None and packet2.frame_id > packet.frame_id
    finally:
        cam.stop()
    assert cam.connected is False
    assert fake_capture.instances[-1].released is True


def test_start_failure_without_any_camera(fake_capture, monkeypatch):
    fake_capture.config["available"] = set()
    import app.camera.manager as manager_mod

    monkeypatch.setattr(manager_mod, "list_camera_names", lambda: [])
    cam = _make_manager()
    with pytest.raises(ServiceError) as exc:
        cam.start(device_id=0)
    assert exc.value.code == ErrorCode.CAMERA_NOT_FOUND
    assert exc.value.to_dict()["recovery_hint"]


def test_start_failure_when_device_busy(fake_capture):
    fake_capture.config["available"] = set()  # 设备存在但打不开
    cam = _make_manager()
    with pytest.raises(ServiceError) as exc:
        cam.start(device_id=0)
    assert exc.value.code == ErrorCode.CAMERA_BUSY
    assert exc.value.http_status == 409


def test_read_failures_mark_camera_disconnected(fake_capture):
    fake_capture.config["available"] = {0}
    cam = _make_manager({"read_fail_limit": 3})
    cam.start(device_id=0)
    fake_capture.config["fail_reads"] = True
    deadline = time.time() + 3.0
    while time.time() < deadline and cam.connected:
        time.sleep(0.05)
    assert cam.connected is False
    err = cam.status()["error"]
    assert err is not None
    assert err["error_code"] == ErrorCode.CAMERA_DISCONNECTED
    assert fake_capture.instances[-1].released is True
    cam.stop()


def test_start_replaces_existing_session(fake_capture):
    fake_capture.config["available"] = {0}
    cam = _make_manager()
    cam.start(device_id=0)
    first = fake_capture.instances[-1]
    cam.start(device_id=0)
    try:
        assert first.released is True
        assert cam.connected is True
    finally:
        cam.stop()
