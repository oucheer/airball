"""AI Air Basketball 桌面客户端壳。

- 启动本地静态/API 服务（仅 127.0.0.1）：提供 web/ 界面与训练摘要本地保存接口。
- 以 Edge 应用窗口模式（Chromium/WebView2 同内核、无地址栏的独立桌面窗口）打开界面；
  找不到 Edge 时回退到 Chrome 或系统默认浏览器。
- `--server-only` 仅启动本地服务（用于自动化测试或浏览器调试）。

说明：最初尝试 pywebview，但在目标 Windows 11 机器上其 WebView2 导航不生效（窗口空白），
因此改为直接拉起 Edge 的 --app 窗口；界面与后端代码完全不变。
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import webbrowser
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

CLIENT_ROOT = Path(__file__).resolve().parent
REPO_ROOT = CLIENT_ROOT.parent
WEB_DIR = CLIENT_ROOT / "web"
DATA_DIR = REPO_ROOT / "data"
LOG_DIR = REPO_ROOT / "logs"
APP_VERSION = "1.0.0"
SUMMARY_FILE_NAME = "training_summaries.jsonl"


def _load_vision_port() -> int:
    env = os.environ.get("AAB_VISION_URL")
    if env:
        parsed = urlparse(env)
        if parsed.port:
            return int(parsed.port)
    cfg = REPO_ROOT / "config" / "vision.yaml"
    try:
        import yaml

        with cfg.open("r", encoding="utf-8") as fh:
            data = yaml.safe_load(fh) or {}
        return int(data.get("server", {}).get("port", 8765))
    except Exception:  # noqa: BLE001
        return 8765


def _setup_logging() -> logging.Logger:
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    logger = logging.getLogger("aab.client")
    logger.setLevel(logging.INFO)
    logger.propagate = False
    if logger.handlers:
        return logger
    fmt = logging.Formatter("%(asctime)s %(levelname)s [%(name)s] %(message)s", "%Y-%m-%d %H:%M:%S")
    stream = logging.StreamHandler(stream=sys.stdout)
    stream.setFormatter(fmt)
    logger.addHandler(stream)
    try:
        from logging.handlers import RotatingFileHandler

        fh = RotatingFileHandler(LOG_DIR / "client.log", maxBytes=2 * 1024 * 1024, backupCount=3, encoding="utf-8")
        fh.setFormatter(fmt)
        logger.addHandler(fh)
    except OSError:
        pass
    return logger


def _find_free_port(start: int, host: str = "127.0.0.1", attempts: int = 20) -> int:
    for port in range(start, start + attempts):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind((host, port))
                return port
            except OSError:
                continue
    raise RuntimeError(f"无法在 {host}:{start}-{start + attempts - 1} 找到可用端口")


class ClientServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 128

    def __init__(self, addr, handler, *, vision_port: int, logger: logging.Logger):
        super().__init__(addr, handler)
        self.vision_port = vision_port
        self.logger = logger

    def handle_error(self, request, client_address) -> None:
        # 浏览器关闭预览/模块连接属正常现象，不打印堆栈噪声
        import sys as _sys

        exc = _sys.exc_info()[1]
        if isinstance(exc, (ConnectionAbortedError, ConnectionResetError, BrokenPipeError)):
            return
        super().handle_error(request, client_address)


class ClientHandler(SimpleHTTPRequestHandler):
    server: ClientServer  # type: ignore[assignment]
    protocol_version = "HTTP/1.1"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WEB_DIR), **kwargs)

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        # 静态资源访问不刷日志，避免噪声
        if self.path.startswith("/api/"):
            self.server.logger.info("%s - %s", self.address_string(), format % args)

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def _send_json(self, payload, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > 2 * 1024 * 1024:
            return None
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:  # noqa: BLE001
            return None

    def do_GET(self):  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path
        if path == "/api/client-config":
            port = self.server.vision_port
            self._send_json(
                {
                    "version": APP_VERSION,
                    "visionHttp": f"http://127.0.0.1:{port}",
                    "visionWs": f"ws://127.0.0.1:{port}/v1/landmarks",
                    "dataDir": str(DATA_DIR),
                    "logDir": str(LOG_DIR),
                    "webDir": str(WEB_DIR),
                    "clientPort": self.server.server_address[1],
                }
            )
            return
        if path == "/api/health":
            self._send_json({"ok": True, "version": APP_VERSION, "time": datetime.now(timezone.utc).isoformat()})
            return
        if path == "/api/summaries":
            self._send_json({"summaries": self._read_summaries()})
            return
        if path.startswith("/api/"):
            self._send_json({"error_code": "NOT_FOUND", "message": "未知接口"}, 404)
            return
        if path == "/":
            self.path = "/index.html"
        super().do_GET()

    def do_POST(self):  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path
        if path == "/api/summaries":
            payload = self._read_json()
            if not isinstance(payload, dict):
                self._send_json({"error_code": "INVALID_REQUEST", "message": "摘要 JSON 无效"}, 400)
                return
            payload.setdefault("created_at", datetime.now(timezone.utc).isoformat())
            payload["saved_at"] = datetime.now(timezone.utc).isoformat()
            try:
                DATA_DIR.mkdir(parents=True, exist_ok=True)
                with (DATA_DIR / SUMMARY_FILE_NAME).open("a", encoding="utf-8") as fh:
                    fh.write(json.dumps(payload, ensure_ascii=False) + "\n")
            except OSError as exc:
                self.server.logger.error("save summary failed: %s", exc)
                self._send_json({"error_code": "SAVE_FAILED", "message": f"写入摘要失败: {exc}"}, 500)
                return
            self.server.logger.info(
                "summary saved: id=%s mode=%s duration=%s makes=%s/%s simulated=%s",
                payload.get("id"), payload.get("mode"), payload.get("duration_sec"), payload.get("makes"), payload.get("shots"), payload.get("simulated"),
            )
            self._send_json({"saved": True, "summary": payload})
            return
        if path == "/api/log":
            payload = self._read_json() or {}
            self.server.logger.info("client[%s]: %s", payload.get("level", "info"), payload.get("message", ""))
            self._send_json({"ok": True})
            return
        self._send_json({"error_code": "NOT_FOUND", "message": "未知接口"}, 404)

    @staticmethod
    def _read_summaries() -> list[dict]:
        path = DATA_DIR / SUMMARY_FILE_NAME
        if not path.exists():
            return []
        items: list[dict] = []
        try:
            with path.open("r", encoding="utf-8") as fh:
                for line in fh:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        obj = json.loads(line)
                        if isinstance(obj, dict):
                            items.append(obj)
                    except Exception:  # noqa: BLE001
                        continue
        except OSError:
            return []
        items.reverse()  # 最新的在前
        return items[:100]


def _find_browser() -> str | None:
    """查找 Chromium 内核浏览器（优先 Edge，其次 Chrome）。"""
    env = os.environ.get("AAB_BROWSER_PATH")
    candidates: list[str] = []
    if env:
        candidates.append(env)
    if os.name == "nt":
        bases = [
            os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)"),
            os.environ.get("PROGRAMFILES", r"C:\Program Files"),
            os.environ.get("LOCALAPPDATA", ""),
        ]
        for base in bases:
            if not base:
                continue
            candidates.append(os.path.join(base, "Microsoft", "Edge", "Application", "msedge.exe"))
            candidates.append(os.path.join(base, "Google", "Chrome", "Application", "chrome.exe"))
    for name in ("msedge", "microsoft-edge", "google-chrome", "chromium", "chromium-browser"):
        found = shutil.which(name)
        if found:
            candidates.append(found)
    for path in candidates:
        if path and os.path.isfile(path):
            return path
    return None


def _run_window(url: str, logger: logging.Logger) -> int:
    """以 Edge/Chrome 应用窗口模式打开桌面界面；窗口关闭后返回。"""
    browser = _find_browser()
    debug_port = os.environ.get("AAB_REMOTE_DEBUG_PORT")
    if not browser:
        logger.warning("未找到 Edge/Chrome，回退到系统默认浏览器：%s", url)
        print("未找到 Edge/Chrome，已在默认浏览器中打开：" + url + "（按 Ctrl+C 结束本地服务）")
        webbrowser.open(url)
        try:
            while True:
                time.sleep(0.5)
        except KeyboardInterrupt:
            pass
        return 0

    # 每次启动使用独立用户数据目录：避免 Edge 复用已有实例导致进程立即退出、窗口与服务生命周期不一致
    profile_dir = DATA_DIR / f"edge-app-profile-{os.getpid()}"
    profile_dir.mkdir(parents=True, exist_ok=True)
    args = [
        browser,
        f"--app={url}",
        "--window-size=1540,1000",
        "--window-position=10,5",
        f"--user-data-dir={profile_dir}",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-networking",
        # 实时交互应用：窗口被遮挡/最小化时也不要节流定时器与渲染循环
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows",
        "--disable-features=msEdgeSidebarV2,msEdgeCollections,msEdgeIdentityFRE,CalculateNativeWinOcclusion",
    ]
    if debug_port:
        args.append(f"--remote-debugging-port={debug_port}")
    logger.info("launching app window: %s", browser)
    # 显式要求窗口正常显示：父进程可能以隐藏/无控制台方式启动，若继承 SW_HIDE 会导致窗口最小化、渲染被节流
    startupinfo = subprocess.STARTUPINFO()
    startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    startupinfo.wShowWindow = 1  # SW_SHOWNORMAL
    try:
        proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, startupinfo=startupinfo)
    except OSError as exc:
        logger.error("无法启动浏览器窗口: %s", exc)
        return 1
    logger.info("app window pid=%s url=%s", proc.pid, url)
    try:
        proc.wait()
    except KeyboardInterrupt:
        proc.terminate()
    logger.info("app window closed (exit=%s)", proc.returncode)
    try:
        shutil.rmtree(profile_dir, ignore_errors=True)
    except Exception:  # noqa: BLE001
        pass
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="AI Air Basketball desktop client shell")
    parser.add_argument("--server-only", action="store_true", help="只启动本地静态/API 服务，不打开桌面窗口")
    parser.add_argument("--port", type=int, default=8770, help="本地客户端服务起始端口")
    parser.add_argument("--no-browser", action="store_true", help="server-only 模式下不自动打开浏览器")
    args = parser.parse_args()

    logger = _setup_logging()
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    vision_port = _load_vision_port()
    try:
        port = _find_free_port(args.port)
    except RuntimeError as exc:
        logger.error("%s", exc)
        return 2
    server = ClientServer(("127.0.0.1", port), ClientHandler, vision_port=vision_port, logger=logger)
    thread = threading.Thread(target=server.serve_forever, name="aab-client-http", daemon=True)
    thread.start()
    url = f"http://127.0.0.1:{port}/"
    logger.info("client server: %s (vision service port %s, web dir %s)", url, vision_port, WEB_DIR)

    if args.server_only:
        print(f"AI Air Basketball client server running at {url} (Ctrl+C to stop)", flush=True)
        try:
            while True:
                time.sleep(0.5)
        except KeyboardInterrupt:
            logger.info("shutdown requested")
        finally:
            server.shutdown()
            server.server_close()
        return 0

    try:
        return _run_window(url, logger)
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    raise SystemExit(main())
