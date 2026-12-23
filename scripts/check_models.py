"""校验 vision-service/models 下的模型文件（SHA-256 + 大小），与 checksums.json 对比。"""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MODELS_DIR = ROOT / "vision-service" / "models"


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    manifest = json.loads((MODELS_DIR / "checksums.json").read_text(encoding="utf-8"))
    ok = True
    for name, meta in manifest["models"].items():
        path = MODELS_DIR / name
        if not path.exists():
            print(f"[MISSING] {name} — 请按 vision-service/models/MODELS.md 下载")
            ok = False
            continue
        size = path.stat().st_size
        digest = sha256(path)
        good = size == meta["size_bytes"] and digest == meta["sha256"]
        print(f"[{'OK' if good else 'BAD'}] {name}  size={size}  sha256={digest[:16]}…")
        if not good:
            ok = False
    print("models check:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
