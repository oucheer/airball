"""HTTP/WS 接口测试（真实模型加载 + 假摄像头）。"""
from __future__ import annotations

import time


def _wait_for(predicate, timeout=15.0, interval=0.1):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        last = predicate()
        if last:
            return last
        time.sleep(interval)
    return last


def test_api_flow(fake_capture):
    fake_capture.config["available"] = {0}
    from fastapi.testclient import TestClient

    from app.main import app

    with TestClient(app) as client:
        # 等待模型加载
        health = _wait_for(
            lambda: (lambda r: r.json() if r.status_code == 200 and r.json()["models"]["pose_loaded"] else None)(client.get("/health")),
            timeout=20.0,
        )
        assert health is not None, "models did not load in time"
        assert health["status"] == "running"
        assert health["models"]["hand_loaded"] is True
        assert health["camera"]["connected"] is False

        # 配置
        cfg = client.get("/v1/config").json()
        assert "vision" in cfg and "motion" in cfg and "mapping" in cfg and "basketball" in cfg
        assert "_warnings" not in cfg

        # 未启动摄像头时预览返回标准错误
        r = client.get("/v1/preview.jpg")
        assert r.status_code == 503
        err = r.json()
        assert err["error_code"] == "PREVIEW_NOT_AVAILABLE"
        assert err["message"] and err["recovery_hint"]

        # 设备列表
        r = client.get("/v1/cameras")
        assert r.status_code == 200
        body = r.json()
        assert body["running"] is False
        assert body["cameras"][0]["name"] == "Fake Camera"

        # 参数校验
        r = client.post("/v1/camera/start", json={"width": 99999})
        assert r.status_code == 400
        assert r.json()["error_code"] == "INVALID_REQUEST"

        # 启动摄像头
        r = client.post("/v1/camera/start", json={"device_id": 0, "width": 640, "height": 480, "target_fps": 30, "mirror_preview": True})
        assert r.status_code == 200, r.text
        cam = r.json()["camera"]
        assert cam["connected"] is True
        assert cam["width"] == 640 and cam["height"] == 480

        # 预览生成
        def _preview():
            resp = client.get("/v1/preview.jpg")
            return resp if resp.status_code == 200 else None

        resp = _wait_for(_preview, timeout=8.0, interval=0.2)
        assert resp is not None, "preview not generated"
        assert resp.headers["content-type"] == "image/jpeg"
        assert resp.content[:2] == b"\xff\xd8"
        assert int(resp.headers["x-frame-id"]) >= 1
        assert int(resp.headers["x-preview-seq"]) >= 1

        # WebSocket：应收到 health 或 landmarks 消息
        received = []
        with client.websocket_connect("/v1/landmarks") as ws:
            for _ in range(6):
                msg = ws.receive_json()
                received.append(msg)
                if any(m.get("type") == "landmarks" for m in received):
                    break
        assert any(m.get("type") in ("health", "landmarks") for m in received)
        landmarks = next((m for m in received if m.get("type") == "landmarks"), None)
        if landmarks is not None:
            assert landmarks["schema_version"] == "2.0"
            assert landmarks["simulated"] is False
            assert landmarks["image"] == {"width": 640, "height": 480, "mirrored": True}
            assert set(landmarks["tracking"]) >= {"person_detected", "pose_confidence", "left_hand_detected", "right_hand_detected"}
            assert "features" in landmarks and "metrics" in landmarks
            assert landmarks["metrics"]["capture_fps"] >= 0

        # 停止摄像头并释放设备
        r = client.post("/v1/camera/stop")
        assert r.status_code == 200
        assert r.json()["camera"]["connected"] is False
        assert fake_capture.instances[-1].released is True

        # 停止后健康状态正常
        h = client.get("/health").json()
        assert h["camera"]["connected"] is False
        assert h["pipeline"]["running"] is True
