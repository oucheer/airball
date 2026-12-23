"""停止 AI Air Basketball 相关进程：关闭桌面应用窗口，结束占用 8765/8770/9222 的进程。"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import app_window  # noqa: E402

PORTS = (8765, 8770, 9222)


def pids_on_port(port: int) -> set[str]:
    pids: set[str] = set()
    try:
        raw = subprocess.run(["netstat", "-ano"], capture_output=True, timeout=10).stdout
        text = raw.decode("utf-8", errors="replace")
        for line in text.splitlines():
            if f"127.0.0.1:{port}" in line and "LISTENING" in line:
                parts = line.split()
                if parts:
                    pids.add(parts[-1])
    except Exception:  # noqa: BLE001
        pass
    return pids


def kill_pid(pid: str) -> None:
    try:  # noqa: SIM105
        subprocess.run(["taskkill", "/PID", str(pid), "/F", "/T"], capture_output=True, timeout=6)
    except Exception:  # noqa: BLE001
        pass


def main() -> int:
    app_window.close_all()
    killed: set[str] = set()
    for port in PORTS:
        for pid in pids_on_port(port):
            if pid not in killed and pid != "0":
                kill_pid(pid)
                killed.add(pid)
    print(f"[stop_all] stopped {len(killed)} process(es) on ports {PORTS}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
