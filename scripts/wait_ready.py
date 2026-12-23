"""等待 HTTP 服务就绪。用法：python scripts/wait_ready.py <url> [--timeout 40] [--grep pose_loaded]"""
from __future__ import annotations

import argparse
import sys
import time
import urllib.request


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("url")
    parser.add_argument("--timeout", type=float, default=40.0)
    parser.add_argument("--grep", default="", help="响应文本必须包含的子串")
    parser.add_argument("--json-path", default="", help="响应 JSON 中必须为真的字段路径，例如 models.pose_loaded")
    args = parser.parse_args()
    deadline = time.time() + args.timeout
    last_err = ""
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(args.url, timeout=2) as resp:
                body = resp.read().decode("utf-8", errors="replace")
                ok = resp.status == 200 and (not args.grep or args.grep in body)
                if ok and args.json_path:
                    import json

                    try:
                        node = json.loads(body)
                        for key in args.json_path.split("."):
                            node = node[key]
                        ok = bool(node)
                    except Exception:  # noqa: BLE001
                        ok = False
                if ok:
                    print(f"[wait_ready] ready: {args.url}")
                    return 0
                last_err = f"status={resp.status}"
        except Exception as exc:  # noqa: BLE001
            last_err = str(exc)
        time.sleep(0.4)
    print(f"[wait_ready] timeout waiting for {args.url}: {last_err}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
