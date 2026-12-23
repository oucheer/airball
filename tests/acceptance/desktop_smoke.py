"""Windows 原生桌面窗口冒烟验证：启动视觉服务 + 桌面客户端（Edge 应用窗口）→ 置顶聚焦 → 截取整个桌面 →
通过视觉服务 API 启动摄像头并读取真实性能指标 → 清理全部进程。

用法：.venv/Scripts/python.exe tests/acceptance/desktop_smoke.py [--skip-camera]
输出：docs/screenshots/10_desktop_window.png、11_desktop_camera.png、desktop_camera_metrics.json
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import app_window  # noqa: E402

PY = ROOT / ".venv" / "Scripts" / "python.exe"
LOGS = ROOT / "logs"
SHOTS = ROOT / "docs" / "screenshots"
CREATE_NO_WINDOW = 0x08000000


def http_json(url: str, method: str = "GET", body: dict | None = None, timeout: float = 5.0):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def wait_for(predicate, timeout: float, interval: float = 0.4):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            result = predicate()
            if result:
                return result
        except Exception:  # noqa: BLE001
            pass
        time.sleep(interval)
    return None


def capture_screen(path: Path) -> None:
    from PIL import ImageGrab

    path.parent.mkdir(parents=True, exist_ok=True)
    ImageGrab.grab().save(path)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--skip-camera", action="store_true")
    args = parser.parse_args()
    LOGS.mkdir(parents=True, exist_ok=True)
    SHOTS.mkdir(parents=True, exist_ok=True)

    app_window.close_all()
    subprocess.run([str(PY), str(ROOT / "scripts" / "stop_all.py")], capture_output=True, creationflags=CREATE_NO_WINDOW)
    vision_proc = client_proc = None
    try:
        print("[smoke] starting vision service...", flush=True)
        vlog = (LOGS / "smoke_vision.log").open("w", encoding="utf-8")
        vision_proc = subprocess.Popen(
            [str(PY), "-u", "run.py"], cwd=str(ROOT / "vision-service"), stdout=vlog, stderr=subprocess.STDOUT,
            creationflags=CREATE_NO_WINDOW,
        )
        health = wait_for(
            lambda: (lambda h: h if h["models"]["pose_loaded"] and h["models"]["hand_loaded"] else None)(
                http_json("http://127.0.0.1:8765/health", timeout=2)
            ),
            timeout=40,
        )
        if not health:
            raise RuntimeError("vision service not ready")
        print(f"[smoke] vision ready: pose={health['models']['pose_model']} hand={health['models']['hand_model']}", flush=True)

        print("[smoke] starting desktop client (Edge app window)...", flush=True)
        clog = (LOGS / "smoke_client.log").open("w", encoding="utf-8")
        client_proc = subprocess.Popen(
            [str(PY), "-u", "main.py"], cwd=str(ROOT / "desktop-client"), stdout=clog, stderr=subprocess.STDOUT,
            creationflags=CREATE_NO_WINDOW,
        )
        cfg = wait_for(lambda: http_json("http://127.0.0.1:8770/api/client-config", timeout=2), timeout=25)
        if not cfg:
            raise RuntimeError("client server not ready")
        # 等待应用窗口出现（Edge 新 profile 冷启动可能需要 10–25s）
        win = wait_for(lambda: app_window.find_windows() or None, timeout=45, interval=0.6)
        if not win:
            raise RuntimeError("app window not found")
        time.sleep(5)
        app_window.focus()
        time.sleep(3)
        capture_screen(SHOTS / "10_desktop_window.png")
        print("[smoke] desktop screenshot: docs/screenshots/10_desktop_window.png", flush=True)

        if not args.skip_camera:
            print("[smoke] starting camera via vision API...", flush=True)
            res = http_json(
                "http://127.0.0.1:8765/v1/camera/start", "POST",
                {"device_id": 0, "width": 1280, "height": 720, "target_fps": 30, "mirror_preview": True}, timeout=20,
            )
            print(f"[smoke] camera connected={res['camera']['connected']} {res['camera']['width']}x{res['camera']['height']}", flush=True)
            time.sleep(4)
            app_window.focus()
            time.sleep(8)
            h2 = http_json("http://127.0.0.1:8765/health", timeout=3)
            metrics = {
                "capture_fps": h2["metrics"]["capture_fps"],
                "landmark_hz": h2["metrics"]["landmark_hz"],
                "preview_fps": h2["metrics"]["preview_fps"],
                "inference_ms": h2["metrics"]["inference_ms"],
                "pose_ms": h2["metrics"]["pose_ms"],
                "hand_ms": h2["metrics"]["hand_ms"],
                "dropped_frames": h2["metrics"]["dropped_frames"],
                "frames_captured": h2["metrics"]["frames_captured"],
                "frames_processed": h2["metrics"]["frames_processed"],
                "ws_clients": h2.get("ws_clients"),
            }
            (SHOTS / "desktop_camera_metrics.json").write_text(json.dumps(metrics, ensure_ascii=False, indent=2), encoding="utf-8")
            print("[smoke] camera metrics:", json.dumps(metrics, ensure_ascii=False), flush=True)
            capture_screen(SHOTS / "11_desktop_camera.png")
            http_json("http://127.0.0.1:8765/v1/camera/stop", "POST", {}, timeout=10)
        print("[smoke] OK", flush=True)
        return 0
    except Exception as exc:  # noqa: BLE001
        print(f"[smoke] FAILED: {exc}", flush=True)
        return 1
    finally:
        app_window.close_all()
        subprocess.run([str(PY), str(ROOT / "scripts" / "stop_all.py")], capture_output=True, creationflags=CREATE_NO_WINDOW)
        for proc in (client_proc, vision_proc):
            if proc is not None and proc.poll() is None:
                subprocess.run(["taskkill", "/PID", str(proc.pid), "/F", "/T"], capture_output=True, creationflags=CREATE_NO_WINDOW)


if __name__ == "__main__":
    raise SystemExit(main())
