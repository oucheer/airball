"""视觉服务启动入口：检查端口占用 → 启动 uvicorn（仅 127.0.0.1）。"""
from __future__ import annotations

import argparse
import socket
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def _port_free(host: str, port: int) -> bool:
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind((host, port))
        return True
    except OSError:
        return False
    finally:
        sock.close()


def main() -> int:
    parser = argparse.ArgumentParser(description="AI Air Basketball Vision Service")
    parser.add_argument("--port", type=int, default=None, help="override server.port from config/vision.yaml")
    parser.add_argument("--host", type=str, default="127.0.0.1")
    args = parser.parse_args()

    from app.config.settings import load_configs, log_dir

    configs = load_configs(force=True)
    host = "127.0.0.1"
    port = int(args.port or configs["vision"]["server"]["port"])
    if args.host not in ("127.0.0.1", "localhost"):
        print(f"[ERROR] 服务只允许绑定 127.0.0.1（收到 {args.host}）。", flush=True)
        return 2
    if not _port_free(host, port):
        log_dir().mkdir(parents=True, exist_ok=True)
        msg = (
            f"[ERROR] 端口 {host}:{port} 已被占用，视觉服务无法启动。\n"
            f"        请关闭占用该端口的程序（例如上次未退出的视觉服务），"
            f"或修改 config/vision.yaml 中的 server.port 后重试。"
        )
        print(msg, flush=True)
        try:
            with (log_dir() / "vision-service.log").open("a", encoding="utf-8") as fh:
                fh.write(msg + "\n")
        except OSError:
            pass
        return 2

    import uvicorn
    from app.main import app

    uvicorn.run(app, host=host, port=port, log_level="warning", access_log=False, use_colors=False)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
