"""Local pose-landmark recorder (JSONL, no video, loopback only).

Stop gracefully: create data/pose_recorder.stop (or let duration expire).
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import time
from datetime import datetime, timezone
from pathlib import Path

import websockets

for _k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
    os.environ.pop(_k, None)


async def collect(args: argparse.Namespace) -> None:
    out_path = Path(args.out).resolve()
    status_path = Path(args.status).resolve()
    pid_path = Path(args.pid_file).resolve()
    stop_path = Path(args.stop_file).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if stop_path.exists():
        stop_path.unlink()
    pid_path.write_text(str(os.getpid()), encoding="utf-8")

    start = time.monotonic()
    stats = {
        "recording": True,
        "profile": "lowload_640x480_hand_interval2_preview6",
        "file": str(out_path),
        "status_file": str(status_path),
        "started_at": datetime.now(timezone.utc).isoformat(),
        "planned_duration_sec": args.duration,
        "pid": os.getpid(),
        "frames_written": 0,
        "person_detected_frames": 0,
        "hand_detected_frames": 0,
        "high_confidence_frames_055": 0,
        "bytes_written": 0,
    }

    def write_status(extra: dict | None = None) -> None:
        s = dict(stats)
        s["elapsed_sec"] = round(time.monotonic() - start, 2)
        s["person_detected_ratio"] = (
            round(s["person_detected_frames"] / s["frames_written"], 4) if s["frames_written"] else 0.0
        )
        s["actual_landmark_hz"] = round(s["frames_written"] / s["elapsed_sec"], 2) if s["elapsed_sec"] > 0 else 0.0
        if extra:
            s.update(extra)
        tmp = status_path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(s, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(status_path)

    def should_stop() -> bool:
        return stop_path.exists() or (time.monotonic() - start >= args.duration)

    write_status()
    last_status = 0.0
    stop_reason = "duration_reached"
    try:
        with out_path.open("a", encoding="utf-8", buffering=65536) as fh:
            while not should_stop():
                if stop_path.exists():
                    stop_reason = "stop_file"
                    break
                try:
                    async with websockets.connect(
                        "ws://127.0.0.1:8765/v1/landmarks", proxy=None, open_timeout=10, max_size=None
                    ) as ws:
                        while not should_stop():
                            raw = await asyncio.wait_for(ws.recv(), timeout=15)
                            msg = json.loads(raw)
                            if msg.get("type") != "landmarks":
                                continue
                            line = json.dumps(msg, ensure_ascii=False, separators=(",", ":")) + "\n"
                            fh.write(line)
                            stats["frames_written"] += 1
                            stats["bytes_written"] += len(line.encode("utf-8"))
                            tr = msg.get("tracking") or {}
                            if tr.get("person_detected"):
                                stats["person_detected_frames"] += 1
                            if tr.get("left_hand_detected") or tr.get("right_hand_detected"):
                                stats["hand_detected_frames"] += 1
                            feat = msg.get("features") or {}
                            pconf = feat.get("pose_confidence") or 0.0
                            if pconf >= 0.55:
                                stats["high_confidence_frames_055"] += 1
                            stats["last_frame_id"] = msg.get("frame_id")
                            stats["last_pose_confidence"] = pconf
                            stats["last_metrics"] = msg.get("metrics")
                            now = time.monotonic()
                            if now - last_status >= 2.0:
                                fh.flush()
                                write_status()
                                last_status = now
                        if stop_path.exists():
                            stop_reason = "stop_file"
                except Exception as exc:  # noqa: BLE001
                    write_status({"last_reconnect_reason": f"{type(exc).__name__}: {exc}"})
                    await asyncio.sleep(2)
        if stop_path.exists():
            stop_path.unlink()
    finally:
        stats["recording"] = False
        stats["stop_reason"] = stop_reason
        stats["ended_at"] = datetime.now(timezone.utc).isoformat()
        write_status()
        try:
            pid_path.unlink()
        except OSError:
            pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--status", required=True)
    parser.add_argument("--pid-file", required=True)
    parser.add_argument("--stop-file", required=True)
    parser.add_argument("--duration", type=float, default=1800)
    asyncio.run(collect(parser.parse_args()))
