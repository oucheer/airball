"""桌面应用窗口辅助工具（Windows）：聚焦 / 关闭所有 AI Air Basketball 应用窗口。

用法：python scripts/app_window.py focus | close-all | list
"""
from __future__ import annotations

import ctypes
import subprocess
import sys
import time
from ctypes import wintypes

TITLE_PREFIX = "AI Air Basketball"
user32 = ctypes.windll.user32
user32.EnumWindows.argtypes = [ctypes.c_void_p, wintypes.LPARAM]
user32.GetWindowTextLengthW.argtypes = [wintypes.HWND]
user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
user32.IsWindowVisible.argtypes = [wintypes.HWND]
user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
user32.MoveWindow.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.BOOL]
user32.SetForegroundWindow.argtypes = [wintypes.HWND]
user32.BringWindowToTop.argtypes = [wintypes.HWND]
user32.SwitchToThisWindow.argtypes = [wintypes.HWND, wintypes.BOOL]
user32.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_uint]


def find_windows() -> list[int]:
    found: list[int] = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def callback(hwnd, _lparam):
        length = user32.GetWindowTextLengthW(hwnd)
        if length and user32.IsWindowVisible(hwnd):
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            if buf.value.startswith(TITLE_PREFIX):
                found.append(hwnd)
        return True

    user32.EnumWindows(callback, 0)
    return found


def list_process_windows() -> list[tuple[int, str]]:
    """返回 (pid, title)：通过 EnumWindows 找到标题以 TITLE_PREFIX 开头的可见窗口。"""
    rows: list[tuple[int, str]] = []
    user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def callback(hwnd, _lparam):
        length = user32.GetWindowTextLengthW(hwnd)
        if length and user32.IsWindowVisible(hwnd):
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            if buf.value.startswith(TITLE_PREFIX):
                pid = wintypes.DWORD()
                user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
                rows.append((int(pid.value), buf.value))
        return True

    user32.EnumWindows(callback, 0)
    return rows


def focus() -> int:
    user32.SetProcessDPIAware()
    handles = find_windows()
    if not handles:
        print("[app_window] no app window found")
        return 1
    hwnd = handles[0]
    user32.ShowWindow(hwnd, 9)  # SW_RESTORE
    user32.MoveWindow(hwnd, 10, 5, 1540, 1000, True)
    # 置顶，避免被其他窗口遮挡后 Chromium 降低渲染帧率（仅测试/演示用）
    HWND_TOPMOST = wintypes.HWND(-1)
    SWP_NOMOVE = 0x0002
    SWP_NOSIZE = 0x0001
    user32.SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE)
    # 解锁前台窗口限制
    user32.keybd_event(0x12, 0, 0, 0)
    user32.BringWindowToTop(hwnd)
    user32.SetForegroundWindow(hwnd)
    user32.SwitchToThisWindow(hwnd, True)
    user32.keybd_event(0x12, 0, 2, 0)
    print(f"[app_window] focused hwnd={hwnd}")
    return 0


def keep_top(duration: float = 180.0, interval: float = 0.4) -> int:
    """在指定时长内周期性把应用窗口置顶（避免被其他窗口遮挡导致 Chromium 降帧）。"""
    HWND_TOPMOST = wintypes.HWND(-1)
    SWP_NOMOVE = 0x0002
    SWP_NOSIZE = 0x0001
    end = time.time() + duration
    user32.IsIconic.argtypes = [wintypes.HWND]
    while time.time() < end:
        for hwnd in find_windows():
            if user32.IsIconic(hwnd):
                user32.ShowWindow(hwnd, 9)  # SW_RESTORE
            user32.SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE)
        time.sleep(interval)
    return 0


def keep_top(duration: float = 180.0, interval: float = 0.4) -> int:
    """在指定时长内周期性把应用窗口置顶（避免被其他窗口遮挡导致 Chromium 降帧）。"""
    HWND_TOPMOST = wintypes.HWND(-1)
    SWP_NOMOVE = 0x0002
    SWP_NOSIZE = 0x0001
    end = time.time() + duration
    user32.IsIconic.argtypes = [wintypes.HWND]
    while time.time() < end:
        for hwnd in find_windows():
            if user32.IsIconic(hwnd):
                user32.ShowWindow(hwnd, 9)  # SW_RESTORE
            user32.SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE)
        time.sleep(interval)
    return 0


def close_all() -> int:
    rows = list_process_windows()
    for pid, title in rows:
        try:
            subprocess.run(["taskkill", "/PID", str(pid), "/F", "/T"], capture_output=True, timeout=6)
        except Exception:  # noqa: BLE001
            pass
    print(f"[app_window] closed {len(rows)} window(s)")
    return 0


def main() -> int:
    cmd = sys.argv[1] if len(sys.argv) > 1 else "list"
    if cmd == "focus":
        return focus()
    if cmd == "keep-top":
        seconds = float(sys.argv[2]) if len(sys.argv) > 2 else 180.0
        return keep_top(seconds)
    if cmd == "keep-top":
        seconds = float(sys.argv[2]) if len(sys.argv) > 2 else 180.0
        return keep_top(seconds)
    if cmd == "close-all":
        return close_all()
    if cmd == "list":
        for pid, title in list_process_windows():
            print(pid, title)
        print("hwnd:", find_windows())
        return 0
    print("usage: app_window.py focus|close-all|list")
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
