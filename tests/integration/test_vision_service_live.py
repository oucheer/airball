"""真实摄像头集成测试（需要摄像头，默认跳过；设置 AAB_RUN_CAMERA_TESTS=1 启用）。

覆盖：视觉服务启动 → /health 模型加载 → /v1/cameras → 启动摄像头 → WebSocket 关键点 schema/单调 frame_id →
预览 JPEG 响应头 → 性能采样 → 停止摄像头释放 → 预览返回 503。
运行：AAB_RUN_CAMERA_TESTS=1 .venv/Scripts/python.exe -m pytest tests/integration -s -q
"""
from __future__ import annotations

import asyncio
import json
import os
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
VISION_DIR = ROOT / "vision-service"
BASE = "http://127.0.0.1:8765"
WS_URL = "ws://127.0.0.1:8765/v1/landmarks"
METRICS_FILE = ROOT / "logs" / "integration_metrics.json"

pytestmark = pytest.mark.skipif(
    os.environ.get("AAB_RUN_CAMERA_TESTS") != "1",
    reason="需要真实摄像头；设置 AAB_RUN_CAMERA_TESTS=1 启用",
)


def _port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(("127.0.0.1", port))
            return True
        except OSError:
            return False


def _http(path: str, method: str = "GET", body: dict | None = None, timeout: float = 20.0):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.status, {k.lower(): v for k, v in resp.headers.items()}, resp.read()


async def _collect_frames(seconds: float):
    import websockets

    frames = []
    async with websockets.connect(WS_URL, max_size=8 * 1024 * 1024) as ws:
        start = time.time()
        while time.time() - start < seconds:
            try:
                raw = await asyncio.wait_for(ws.recv(), timeout=1.0)
            except asyncio.TimeoutError:
                continue
            msg = json.loads(raw)
            if msg.get("type") == "landmarks":
                frames.append(msg)
    return frames


@pytest.fixture(scope="module")
def live_service():
    if not _port_free(8765):
        pytest.skip("端口 8765 被占用，先停止已有视觉服务")
    env = dict(os.environ)
    proc = subprocess.Popen(
        [sys.executable, "-u", "run.py"], cwd=str(VISION_DIR), env=env,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    deadline = time.time() + 40
    health = None
    while time.time() < deadline:
        try:
            _, _, raw = _http("/health", timeout=2)
            health = json.loads(raw)
            if health["models"]["pose_loaded"] and health["models"]["hand_loaded"]:
                break
        except Exception:  # noqa: BLE001
            pass
        time.sleep(0.4)
    if not health or not health["models"]["pose_loaded"]:
        proc.terminate()
        pytest.fail("视觉服务未在 40s 内就绪")
    yield health
    try:
        _http("/v1/camera/stop", "POST", {}, timeout=5)
    except Exception:  # noqa: BLE001
        pass
    proc.terminate()
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        proc.kill()


def test_health_and_models(live_service):
    assert live_service["status"] == "running"
    assert live_service["models"]["hand_loaded"] is True
    assert live_service["camera"]["connected"] is False
    assert live_service["pipeline"]["running"] is True


def test_cameras_and_preview_error_before_start(live_service):
    status, _, raw = _http("/v1/cameras")
    assert status == 200
    body = json.loads(raw)
    assert "cameras" in body
    assert body["running"] is False
    assert len(body["cameras"]) >= 1, "未检测到摄像头，无法进行真机集成测试"
    try:
        _http("/v1/preview.jpg", timeout=3)
        raise AssertionError("未启动摄像头时预览应返回错误")
    except urllib.error.HTTPError as exc:
        assert exc.code == 503
        payload = json.loads(exc.read().decode("utf-8"))
        assert payload["error_code"] == "PREVIEW_NOT_AVAILABLE"


def test_real_camera_stream_preview_and_performance(live_service):
    status, _, raw = _http("/v1/camera/start", "POST", {
        "device_id": 0, "width": 1280, "height": 720, "target_fps": 30, "mirror_preview": True,
    })
    assert status == 200, raw[:300]
    health = json.loads(raw)
    assert health["camera"]["connected"] is True
    assert health["camera"]["width"] == 1280 and health["camera"]["height"] == 720

    # 预览 JPEG（等待首帧）
    preview = None
    deadline = time.time() + 8
    while time.time() < deadline:
        try:
            st, headers, content = _http("/v1/preview.jpg", timeout=3)
            if st == 200:
                preview = (headers, content)
                break
        except Exception:  # noqa: BLE001
            pass
        time.sleep(0.2)
    assert preview is not None, "未获取到预览图"
    headers, content = preview
    assert content[:2] == b"\xff\xd8"
    assert headers.get("x-frame-id", "").isdigit()
    assert int(headers["x-preview-seq"]) >= 1

    # WebSocket 关键点流采样 8 秒
    frames = asyncio.run(_collect_frames(8.0))
    assert len(frames) >= 10, f"关键点帧过少: {len(frames)}"
    ids = [f["frame_id"] for f in frames]
    assert ids == sorted(ids) and len(set(ids)) == len(ids), "frame_id 应单调递增且不重复"
    sample = frames[-1]
    assert sample["schema_version"] == "2.0"
    assert sample["simulated"] is False
    assert sample["image"] == {"width": 1280, "height": 720, "mirrored": True}
    assert set(sample["tracking"]) >= {"person_detected", "pose_confidence", "left_hand_detected", "right_hand_detected"}
    assert sample["metrics"]["capture_fps"] > 0
    if sample["tracking"]["person_detected"]:
        assert len(sample["pose_landmarks"]) == 33
        assert [p["id"] for p in sample["pose_landmarks"]] == list(range(33))
    for hand in sample["hands"]:
        assert hand["handedness"] in ("Left", "Right")
        assert len(hand["landmarks"]) == 21
        assert "palm_center" in hand
    assert "hands" in sample["features"]

    # 健康指标
    _, _, raw = _http("/health", timeout=5)
    h = json.loads(raw)
    metrics = {
        "capture_fps": h["metrics"]["capture_fps"],
        "landmark_hz": h["metrics"]["landmark_hz"],
        "preview_fps": h["metrics"]["preview_fps"],
        "inference_ms": h["metrics"]["inference_ms"],
        "pose_ms": h["metrics"]["pose_ms"],
        "hand_ms": h["metrics"]["hand_ms"],
        "dropped_frames": h["metrics"]["dropped_frames"],
        "frames_captured": h["metrics"]["frames_captured"],
        "frames_processed": h["metrics"]["frames_processed"],
        "ws_frames_in_8s": len(frames),
        "person_detected_last": sample["tracking"]["person_detected"],
        "pose_confidence_last": sample["tracking"]["pose_confidence"],
        "hands_last": len(sample["hands"]),
    }
    METRICS_FILE.parent.mkdir(parents=True, exist_ok=True)
    METRICS_FILE.write_text(json.dumps(metrics, ensure_ascii=False, indent=2), encoding="utf-8")
    print("\n[integration metrics]", json.dumps(metrics, ensure_ascii=False))

    # 停止并释放
    st, _, raw = _http("/v1/camera/stop", "POST", {})
    assert st == 200
    assert json.loads(raw)["camera"]["connected"] is False
    try:
        _http("/v1/preview.jpg", timeout=3)
        raise AssertionError("停止后预览应返回错误")
    except urllib.error.HTTPError as exc:
        assert exc.code == 503
