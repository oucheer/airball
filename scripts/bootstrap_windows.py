"""Windows 环境一键安装：创建 .venv → 安装锁定依赖 → 校验/下载模型 → 自检。
用法（系统 Python 或 venv Python 均可）：python scripts/bootstrap_windows.py
"""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VENV_DIR = ROOT / ".venv"
VENV_PY = VENV_DIR / "Scripts" / "python.exe"
REQ_LOCK = ROOT / "vision-service" / "requirements-lock.txt"
MODELS_DIR = ROOT / "vision-service" / "models"


def run(cmd: list[str], **kwargs) -> int:
    print(">>", " ".join(str(c) for c in cmd), flush=True)
    return subprocess.call(cmd, **kwargs)


def ensure_models() -> bool:
    manifest = json.loads((MODELS_DIR / "checksums.json").read_text(encoding="utf-8"))
    ok = True
    for name, meta in manifest["models"].items():
        path = MODELS_DIR / name
        need = True
        if path.exists():
            h = hashlib.sha256(path.read_bytes()).hexdigest()
            need = not (h == meta["sha256"] and path.stat().st_size == meta["size_bytes"])
            if not need:
                print(f"[models] {name} 已存在且校验通过")
        if need:
            print(f"[models] 下载 {name} ...", flush=True)
            try:
                urllib.request.urlretrieve(meta["url"], path)
                h = hashlib.sha256(path.read_bytes()).hexdigest()
                if h != meta["sha256"]:
                    print(f"[models] 校验失败: {name}")
                    ok = False
            except Exception as exc:  # noqa: BLE001
                print(f"[models] 下载失败 {name}: {exc}")
                print(f"         请手动下载 {meta['url']} 放置到 {path}（见 vision-service/models/MODELS.md）")
                ok = False
    return ok


def main() -> int:
    if not VENV_PY.exists():
        print("[bootstrap] 创建虚拟环境 .venv ...")
        code = run([sys.executable, "-m", "venv", str(VENV_DIR)])
        if code != 0:
            print("[bootstrap] 创建虚拟环境失败")
            return 1
    print("[bootstrap] 安装锁定依赖 ...")
    code = run([str(VENV_PY), "-m", "pip", "install", "--upgrade", "pip", "-q"])
    code = run([str(VENV_PY), "-m", "pip", "install", "-q", "-r", str(REQ_LOCK)])
    if code != 0:
        print("[bootstrap] 依赖安装失败，请检查网络或使用离线 wheel")
        return 1
    models_ok = ensure_models()
    print("[bootstrap] 运行环境自检 ...")
    run([str(VENV_PY), str(ROOT / "scripts" / "check_environment.py")])
    if not models_ok:
        print("[bootstrap] 模型文件不完整，请按 vision-service/models/MODELS.md 处理")
        return 1
    print("[bootstrap] 完成。双击 start_windows.bat 启动。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
