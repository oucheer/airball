"""环境自检（可复现验收）。用法：python scripts/check_environment.py"""
from __future__ import annotations

import hashlib
import importlib
import json
import os
import platform
import shutil
import socket
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MODELS_DIR = ROOT / "vision-service" / "models"
REQUIRED_MODULES = [
    ("mediapipe", "mediapipe"),
    ("cv2", "opencv-contrib-python"),
    ("fastapi", "fastapi"),
    ("uvicorn", "uvicorn"),
    ("websockets", "websockets"),
    ("yaml", "PyYAML"),
    ("numpy", "numpy"),
]
TEST_MODULES = [("pytest", "pytest"), ("httpx", "httpx"), ("PIL", "pillow")]


def ok(label: str, value: str, good: bool = True) -> bool:
    print(f"[{'OK ' if good else 'WARN'}] {label}: {value}")
    return good


def check_port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind(("127.0.0.1", port))
            return True
        except OSError:
            return False


def main() -> int:
    problems: list[str] = []
    print("== AI Air Basketball 环境自检 ==")
    print(f"OS: {platform.platform()}  Python: {sys.version.split()[0]}  Executable: {sys.executable}")
    print(f"仓库: {ROOT}")
    if os.name != "nt":
        problems.append("非 Windows 平台")
    if sys.version_info[:2] != (3, 13):
        problems.append(f"建议 Python 3.13（当前 {sys.version.split()[0]}）")

    venv_py = ROOT / ".venv" / "Scripts" / "python.exe"
    if venv_py.exists():
        print(f"[OK ] 虚拟环境: {venv_py}")
    else:
        problems.append("未找到 .venv，请运行 scripts/bootstrap_windows.ps1")

    for module, package in REQUIRED_MODULES + TEST_MODULES:
        try:
            mod = importlib.import_module(module)
            ver = getattr(mod, "__version__", "")
            print(f"[OK ] 依赖 {package}: {ver}")
        except Exception as exc:  # noqa: BLE001
            problems.append(f"缺少依赖 {package}: {exc}")
            print(f"[BAD] 依赖 {package}: {exc}")

    # 模型文件校验
    manifest_path = MODELS_DIR / "checksums.json"
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        for name, meta in manifest["models"].items():
            path = MODELS_DIR / name
            if not path.exists():
                print(f"[BAD] 模型缺失: {name}")
                if name in ("pose_landmarker_lite.task", "hand_landmarker.task"):
                    problems.append(f"模型缺失 {name}")
                continue
            h = hashlib.sha256(path.read_bytes()).hexdigest()
            good = h == meta["sha256"] and path.stat().st_size == meta["size_bytes"]
            print(f"[{'OK ' if good else 'BAD'}] 模型 {name}: {path.stat().st_size} B sha256={h[:16]}…")
            if not good and name in ("pose_landmarker_lite.task", "hand_landmarker.task"):
                problems.append(f"模型校验失败 {name}")
    else:
        problems.append("缺少 models/checksums.json")

    # 配置
    for name in ("vision.yaml", "motion.yaml", "mapping.yaml", "basketball.yaml"):
        p = ROOT / "config" / name
        print(f"[{'OK ' if p.exists() else 'BAD'}] 配置 config/{name}")
        if not p.exists():
            problems.append(f"缺少配置 {name}")

    # 端口
    for port, label in ((8765, "视觉服务"), (8770, "客户端服务")):
        free = check_port_free(port)
        print(f"[{'OK ' if free else 'WARN'}] 端口 127.0.0.1:{port}（{label}）: {'空闲' if free else '被占用'}")
        if not free:
            problems.append(f"端口 {port} 被占用（可先运行 stop_windows.bat）")

    # 浏览器内核
    edge_candidates = [
        Path(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")) / "Microsoft/Edge/Application/msedge.exe",
        Path(os.environ.get("PROGRAMFILES", r"C:\Program Files")) / "Microsoft/Edge/Application/msedge.exe",
    ]
    edge = next((p for p in edge_candidates if p.exists()), None) or shutil.which("msedge")
    if edge:
        print(f"[OK ] Edge 应用窗口内核: {edge}")
    else:
        print("[WARN] 未找到 Microsoft Edge（客户端将回退到默认浏览器）")

    node = shutil.which("node")
    print(f"[{'OK ' if node else 'WARN'}] Node.js（仅前端单元测试/E2E 需要）: {node or '未安装'}")

    # 摄像头设备
    try:
        raw = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command",
             "Get-PnpDevice -Class Camera -Status OK -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FriendlyName"],
            capture_output=True, timeout=10, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ).stdout.decode("utf-8", errors="replace")
        names = [line.strip() for line in raw.splitlines() if line.strip()]
        print(f"[{'OK ' if names else 'WARN'}] 摄像头设备: {names or '未检测到（可先连接摄像头）'}")
    except Exception as exc:  # noqa: BLE001
        print(f"[WARN] 摄像头枚举失败: {exc}")

    print("\n== 结论 ==")
    if problems:
        for p in problems:
            print(" -", p)
        print(f"发现 {len(problems)} 个问题，请按提示处理。")
        return 1
    print("环境检查通过。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
