"""Windows 摄像头设备名称枚举（仅用于展示，实际采集由 OpenCV 完成）。"""
from __future__ import annotations

import os
import subprocess
import threading
import time

_CACHE_LOCK = threading.Lock()
_NAME_CACHE: tuple[float, list[str]] | None = None
_CACHE_TTL_SEC = 20.0


def _query_camera_names() -> list[str]:
    if os.name != "nt":
        return []
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    cmd = [
        "powershell",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-PnpDevice -Class Camera -Status OK -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FriendlyName",
    ]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=5,
            creationflags=creationflags,
            encoding="utf-8",
            errors="replace",
        )
    except Exception:  # noqa: BLE001
        return []
    return [line.strip() for line in (proc.stdout or "").splitlines() if line.strip()]


def list_camera_names(force: bool = False) -> list[str]:
    """返回系统摄像头友好名称列表（带缓存）；失败时返回空列表。"""
    global _NAME_CACHE
    with _CACHE_LOCK:
        now = time.monotonic()
        if not force and _NAME_CACHE is not None and now - _NAME_CACHE[0] < _CACHE_TTL_SEC:
            return list(_NAME_CACHE[1])
    names = _query_camera_names()
    with _CACHE_LOCK:
        _NAME_CACHE = (time.monotonic(), names)
    return names


def clear_cache() -> None:
    global _NAME_CACHE
    with _CACHE_LOCK:
        _NAME_CACHE = None
