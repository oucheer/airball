"""Download the Mixkit source videos used by the web-pose training pipeline.

Raw MP4 files are intentionally NOT committed to GitHub (Mixkit Stock Video Free
License does not permit redistributing raw stock files as standalone downloads,
and 33 clips total ~137 MB). Pose sequences (`data/web_videos/seq/*.json`) are
already committed, so training and live skeleton replay work right after clone.
Run this script if you also want the original MP4 video playback / overlay review.

Usage:
    python data/web_pose_tools/download_web_videos.py
    python data/web_pose_tools/download_web_videos.py --extract-pose
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[2]
VID_DIR = ROOT / "data" / "web_videos"
RAW_DIR = VID_DIR / "raw"


def wanted_ids(all_candidates: bool, extra_ids: list[str] | None = None) -> list[str]:
    ids = {p.stem.split("_")[1] for p in (VID_DIR / "seq").glob("mixkit_*.json")}
    if all_candidates:
        import json

        cands = json.loads((VID_DIR / "candidates.json").read_text(encoding="utf-8"))
        ids |= {str(c["id"]) for c in cands if c.get("source") == "mixkit" and c.get("url_720")}
    for raw in extra_ids or []:
        ids |= {v.strip() for v in raw.split(",") if v.strip()}
    return sorted(ids, key=int)


def download_one(vid: str, url: str) -> str:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    dst = RAW_DIR / f"mixkit_{vid}.mp4"
    if dst.exists() and dst.stat().st_size > 100_000:
        return f"skip {vid} (already exists, {dst.stat().st_size // 1024} KB)"
    with httpx.stream("GET", url, timeout=60, follow_redirects=True, trust_env=False) as r:
        r.raise_for_status()
        tmp = dst.with_suffix(".mp4.part")
        with tmp.open("wb") as f:
            for chunk in r.iter_bytes(chunk_size=65536):
                f.write(chunk)
        tmp.replace(dst)
    return f"ok   {vid} ({dst.stat().st_size // 1024} KB)"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--all-candidates", action="store_true", help="Download all candidates in candidates.json, not only used ones")
    ap.add_argument("--ids", default="", help="Comma-separated extra Mixkit ids to download/extract, e.g. 44446,44455")
    ap.add_argument("--extract-pose", action="store_true", help="Re-extract 10Hz MediaPipe PoseLandmarker 33-point sequences (skipped if seq json exists)")
    args = ap.parse_args()

    import json

    cands = {str(c["id"]): c for c in json.loads((VID_DIR / "candidates.json").read_text(encoding="utf-8"))}
    ids = wanted_ids(args.all_candidates, [args.ids] if args.ids else None)
    tasks = []
    for vid in ids:
        url = cands.get(vid, {}).get("url_720") or f"https://assets.mixkit.co/videos/{vid}/{vid}-720.mp4"
        tasks.append((vid, url))

    with ThreadPoolExecutor(max_workers=4) as ex:
        futures = [(vid, ex.submit(download_one, vid, url)) for vid, url in tasks]
        for vid, fut in futures:
            try:
                print(fut.result())
            except Exception as exc:  # noqa: BLE001 - one dead URL must not abort the batch
                print(f"fail {vid}: {exc}")

    if args.extract_pose:
        import cv2
        import mediapipe as mp

        model_path = ROOT / "vision-service" / "models" / "pose_landmarker_lite.task"
        (VID_DIR / "seq").mkdir(parents=True, exist_ok=True)
        for vid in ids:
            out_json = VID_DIR / "seq" / f"mixkit_{vid}.json"
            if out_json.exists():
                continue
            opts = mp.tasks.vision.PoseLandmarkerOptions(
                base_options=mp.tasks.BaseOptions(model_asset_path=str(model_path)),
                running_mode=mp.tasks.vision.RunningMode.IMAGE,
                num_poses=1,
            )
            cap = cv2.VideoCapture(str(RAW_DIR / f"mixkit_{vid}.mp4"))
            fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
            step = max(1, round(fps / 10.0))
            frames_out = []
            idx = 0
            with mp.tasks.vision.PoseLandmarker.create_from_options(opts) as lm:
                while True:
                    ok, bgr = cap.read()
                    if not ok:
                        break
                    if idx % step == 0:
                        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
                        res = lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))
                        pose = []
                        conf_proxy = 0.0
                        if res.pose_landmarks:
                            pl = res.pose_landmarks[0]
                            pose = [[p.x, p.y, p.z, p.visibility] for p in pl]
                            conf_proxy = float(sum(p.visibility for p in pl[11:25]) / max(1, len(pl[11:25])))
                        frames_out.append({
                            "t": round(idx / fps, 4),
                            "frame_index": idx,
                            "detected": bool(res.pose_landmarks),
                            "pose_conf_proxy": round(conf_proxy, 4),
                            "pose": pose,
                        })
                    idx += 1
            cap.release()
            out_json.write_text(json.dumps({"source": f"mixkit_{vid}", "fps": fps, "frames": frames_out}, ensure_ascii=False), encoding="utf-8")
            print(f"pose extracted {vid}: {len(frames_out)} frames")


if __name__ == "__main__":
    main()
