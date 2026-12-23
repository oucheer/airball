"""打包可分发目录与 zip：dist/AI-Air-Basketball/ 与 dist/AI-Air-Basketball-<version>.zip。
不包含 .venv / node_modules / 运行日志 / 临时数据；接收方运行 scripts\\bootstrap_windows.ps1 即可复现环境。
"""
from __future__ import annotations

import shutil
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
NAME = "AI-Air-Basketball"
VERSION = "1.0.0"

INCLUDE = [
    "README.md",
    "start_windows.bat",
    "stop_windows.bat",
    "config",
    "scripts",
    "vision-service",
    "desktop-client",
    "docs",
    "tests",
]
IGNORE_NAMES = {
    "__pycache__", ".pytest_cache", "node_modules", ".venv", "edge-app-profile", "logs", "data", "dist",
    "e2e_vision.log", "e2e_client.log", "e2e_desktop_app.log", "smoke_vision.log", "smoke_client.log",
    "spawn_test.log", "probe_vision.log", "probe_app.log", "desktop_probe.log", "desk_check.jpg",
}


def ignore(dir_path: str, names: list[str]) -> set[str]:
    ignored = set()
    for n in names:
        if n in IGNORE_NAMES or n.endswith(".pyc") or n.startswith("edge-app-profile") or n.startswith("~"):
            ignored.add(n)
    return ignored


def main() -> int:
    target = DIST / NAME
    if target.exists():
        shutil.rmtree(target)
    target.mkdir(parents=True, exist_ok=True)
    for item in INCLUDE:
        src = ROOT / item
        if not src.exists():
            print(f"[package] skip missing: {item}")
            continue
        dst = target / item
        if src.is_dir():
            shutil.copytree(src, dst, ignore=ignore)
        else:
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
    (target / "logs").mkdir(exist_ok=True)
    (target / "data").mkdir(exist_ok=True)
    (target / "logs" / ".gitkeep").write_text("", encoding="utf-8")
    (target / "data" / ".gitkeep").write_text("", encoding="utf-8")

    # 精简文档截图体积：保留关键截图
    shots = target / "docs" / "screenshots"
    if shots.exists():
        for f in list(shots.iterdir()):
            if f.name.startswith("d0") or f.name.startswith("d1") or f.name.startswith("0"):
                continue
            if f.suffix in (".jpg", ".png"):
                f.unlink()

    zip_path = DIST / f"{NAME}-{VERSION}.zip"
    if zip_path.exists():
        zip_path.unlink()
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file in target.rglob("*"):
            if file.is_file():
                zf.write(file, file.relative_to(DIST))
    size_mb = zip_path.stat().st_size / (1024 * 1024)
    files = sum(1 for _ in target.rglob("*") if _.is_file())
    print(f"[package] dist folder: {target} ({files} files)")
    print(f"[package] zip: {zip_path} ({size_mb:.1f} MB)")
    print("[package] 接收方：解压后运行 scripts\\bootstrap_windows.ps1（首次）→ start_windows.bat")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
