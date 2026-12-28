"""Stream web-video Pose 33 landmarks as Airball-standard landmark frames over WebSocket.

Converts offline MediaPipe Pose sequences (10 Hz) into smooth 30 Hz Airball frames:
  - linear interpolation + light EMA smoothing
  - canonical torso scale normalization (so anchor displacement/velocities match Airball thresholds)
  - synthetic 21-point hand around the dominant wrist + wrist/palm velocity + real elbow angle
  - precomputed ML classifier prediction per raw frame (batched once per segment, cached)

All frames carry `simulated: true` and a `replay` metadata block (honest UI labeling).
"""
from __future__ import annotations

import asyncio
import json
import math
import time
from pathlib import Path
from typing import Any

import joblib
import numpy as np
from fastapi import WebSocket, WebSocketDisconnect

ROOT = Path(__file__).resolve().parents[2]
SEQ_DIR = ROOT / "data" / "web_videos" / "seq"
OUT_DIR = ROOT / "data" / "web_action_dataset_v1"

import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_and_train as bt  # noqa: E402
from train_dashboard_server_common import prepare_window  # noqa: E402

POSE_NAMES = [
    "nose", "left_eye_inner", "left_eye", "left_eye_outer", "right_eye_inner", "right_eye", "right_eye_outer",
    "left_ear", "right_ear", "mouth_left", "mouth_right", "left_shoulder", "right_shoulder", "left_elbow", "right_elbow",
    "left_wrist", "right_wrist", "left_pinky", "right_pinky", "left_index", "right_index", "left_thumb", "right_thumb",
    "left_hip", "right_hip", "left_knee", "right_knee", "left_ankle", "right_ankle", "left_heel", "right_heel",
    "left_foot_index", "right_foot_index",
]
FINGER_DIRS = [(-0.85, 0.35), (-0.35, -0.8), (0.0, -1.0), (0.35, -0.8), (0.75, -0.45)]
HAND_SCALE = 0.06

# Default showcase loop: dribble -> front shot -> jump shot (cycles forever)
DEFAULT_SEGMENTS = [
    {"vid": "2272", "t0": 0.4, "t1": 5.4, "label": "dribble", "dominant": "Auto", "note": "连续运球"},
    {"vid": "2278", "t0": 2.5, "t1": 4.7, "label": "shoot", "dominant": "Right", "note": "正面投篮"},
    {"vid": "44451", "t0": 9.9, "t1": 12.5, "label": "shoot", "dominant": "Right", "note": "低角度投篮"},
]


def _angle_deg(a: np.ndarray, b: np.ndarray, c: np.ndarray) -> float:
    ba, bc = a - b, c - b
    cos = float(np.dot(ba, bc) / (np.linalg.norm(ba) * np.linalg.norm(bc) + 1e-9))
    return math.degrees(math.acos(max(-1.0, min(1.0, cos))))


def _round5(v: float) -> float:
    return round(float(v), 5)


class ReplayHub:
    def __init__(self) -> None:
        self.clients: set[WebSocket] = set()
        self.task: asyncio.Task | None = None
        self.segments: list[dict[str, Any]] = [dict(s) for s in DEFAULT_SEGMENTS]
        self.seg_idx = 0
        self.play_t = float(self.segments[0]["t0"])
        self.seg_cache: dict[str, dict[str, Any]] = {}
        self.seq_cache: dict[str, dict] = {}
        self.clf = None
        self._smoothed: np.ndarray | None = None
        self._prev_palm: np.ndarray | None = None
        self._prev_wrist: np.ndarray | None = None
        self._ema_v = np.zeros(2)
        self._ema_vw = np.zeros(2)
        self._frame_id = 0

    def _load_clf(self):
        if self.clf is None:
            self.clf = joblib.load(OUT_DIR / "action_classifier.joblib")
        return self.clf

    def _load_seq(self, vid: str) -> dict:
        if vid not in self.seq_cache:
            self.seq_cache[vid] = json.loads((SEQ_DIR / f"mixkit_{vid}.json").read_text(encoding="utf-8"))
        return self.seq_cache[vid]

    def _get_segment_data(self, seg: dict[str, Any]) -> dict[str, Any]:
        key = f"{seg['vid']}_{seg['t0']:.2f}_{seg['t1']:.2f}_{seg.get('dominant', 'Auto')}"
        if key in self.seg_cache:
            return self.seg_cache[key]
        data = self._load_seq(str(seg["vid"]))
        frames = data["frames"]
        ts_all = np.array([f["t"] for f in frames], dtype=np.float64)
        g0 = int(np.searchsorted(ts_all, seg["t0"] - 0.01, side="left"))
        g1 = int(np.searchsorted(ts_all, seg["t1"] + 0.01, side="right")) - 1
        g0 = max(0, min(g0, len(frames) - 1))
        g1 = max(g0 + 1, min(g1, len(frames) - 1))
        sub = frames[g0:g1 + 1]
        ts = np.array([f["t"] for f in sub], dtype=np.float64)

        # Forward/backward fill undetected frames from nearest detected frame in segment
        P = np.zeros((len(sub), 33, 4), dtype=np.float64)
        last_good = None
        for i, f in enumerate(sub):
            if f.get("detected") and f.get("pose"):
                P[i] = np.array([[p[0], p[1], p[2], p[3]] for p in f["pose"]], dtype=np.float64)
                last_good = P[i].copy()
            elif last_good is not None:
                P[i] = last_good
        if last_good is None:
            # Segment has no detections; mark empty and handle gracefully
            raise ValueError(f"Segment {key} has no detected poses")
        # Backfill leading missing frames with first detected
        first_det = next((i for i, f in enumerate(sub) if f.get("detected") and f.get("pose")), None)
        for i in range(first_det or 0):
            P[i] = P[first_det]

        sh_mid = (P[:, 11, :2] + P[:, 12, :2]) / 2.0
        hip_mid = (P[:, 23, :2] + P[:, 24, :2]) / 2.0
        torso = np.linalg.norm(sh_mid - hip_mid, axis=1)
        torso_med = float(np.median(torso[torso > 0.02])) if np.any(torso > 0.02) else 0.2
        scale = float(np.clip(0.20 / max(torso_med, 1e-3), 0.85, 2.4))
        sh_cx = float(np.median(sh_mid[:, 0]))
        sh_cy = float(np.median(sh_mid[:, 1]))

        # Normalize positions: shoulder mid -> (0.5, 0.37)
        Q = np.zeros((len(sub), 33, 3), dtype=np.float64)  # x, y, z
        Q[:, :, 0] = (P[:, :, 0] - sh_cx) * scale + 0.5
        Q[:, :, 1] = (P[:, :, 1] - sh_cy) * scale + 0.37
        Q[:, :, 2] = P[:, :, 2] * scale
        VIS = np.clip(P[:, :, 3], 0.2, 0.99)

        # Auto dominant hand = wrist with higher motion energy
        lw_energy = float(np.sum(np.linalg.norm(np.diff(Q[:, 15, :2], axis=0), axis=1)))
        rw_energy = float(np.sum(np.linalg.norm(np.diff(Q[:, 16, :2], axis=0), axis=1)))
        dom_pref = str(seg.get("dominant", "Auto"))
        if dom_pref == "Auto" or not dom_pref:
            dom = "Left" if lw_energy > rw_energy * 1.15 else "Right"
        else:
            dom = "Left" if dom_pref == "Left" else "Right"

        # Precompute batched ML predictions for windows ending inside segment
        ml_by_g: dict[int, dict[str, Any]] = {}
        try:
            clf = self._load_clf()
            feats_list, g_idxs = [], []
            for g in range(max(bt.WINDOW - 1, g0), min(len(frames), g1 + 1)):
                prep = prepare_window(frames[g - bt.WINDOW + 1:g + 1])
                if prep is None:
                    continue
                norm_seq, hips = prep
                feats_list.append(bt.extract_features(norm_seq, hips))
                g_idxs.append(g)
            if feats_list:
                Xb = np.array(feats_list, dtype=np.float64)
                pb = clf.predict(Xb)
                pr = clf.predict_proba(Xb)
                classes = [str(c) for c in clf.classes_]
                for i_g, g in enumerate(g_idxs):
                    ml_by_g[g] = {
                        "pred": str(pb[i_g]),
                        "probs": {c: round(float(pr[i_g][ci]), 4) for ci, c in enumerate(classes)},
                    }
        except Exception:
            pass

        out = {"ts": ts, "Q": Q, "VIS": VIS, "dom": dom, "g0": g0, "ml_by_g": ml_by_g, "fps": float(data.get("fps", 24))}
        self.seg_cache[key] = out
        return out

    def set_segments(self, segments: list[dict[str, Any]]) -> None:
        if not segments:
            return
        clean = []
        for s in segments:
            vid = str(s.get("vid", ""))
            if not vid.isdigit():
                continue
            t0, t1 = float(s["t0"]), float(s["t1"])
            if t1 - t0 < 0.8:
                continue
            clean.append({
                "vid": vid, "t0": t0, "t1": t1,
                "label": str(s.get("label", "")),
                "dominant": str(s.get("dominant", "Auto")),
                "note": str(s.get("note", "")),
            })
        if not clean:
            return
        self.segments = clean
        self.seg_idx = 0
        self.play_t = clean[0]["t0"]
        self._smoothed = None
        self._prev_palm = None
        self._prev_wrist = None
        self._ema_v[:] = 0
        self._ema_vw[:] = 0
        # Pre-build first segment outside tick hot path
        self._get_segment_data(clean[0])

    def _make_frame(self, seg: dict[str, Any]) -> dict[str, Any] | None:
        try:
            sd = self._get_segment_data(seg)
        except Exception:
            return None
        ts, Q, VIS = sd["ts"], sd["Q"], sd["VIS"]
        t = min(max(self.play_t, float(ts[0])), float(ts[-1]))
        idx = int(np.searchsorted(ts, t, side="right")) - 1
        idx = max(0, min(idx, len(ts) - 2))
        span = max(float(ts[idx + 1] - ts[idx]), 1e-4)
        alpha = float(np.clip((t - ts[idx]) / span, 0.0, 1.0))
        xyz = Q[idx] * (1 - alpha) + Q[idx + 1] * alpha  # (33, 3)
        vis = VIS[idx] * (1 - alpha) + VIS[idx + 1] * alpha

        # Light EMA smoothing for smooth 30Hz motion
        if self._smoothed is None:
            self._smoothed = xyz.copy()
        else:
            self._smoothed = 0.6 * xyz + 0.4 * self._smoothed
        S = self._smoothed

        dom = sd["dom"]
        sh_i, el_i, wr_i = (11, 13, 15) if dom == "Left" else (12, 14, 16)
        wx, wy = float(S[wr_i, 0]), float(S[wr_i, 1])
        palmX, palmY = wx, wy - HAND_SCALE * 0.45
        hpts = [{"x": round(palmX, 5), "y": round(palmY + HAND_SCALE * 0.45, 5), "z": 0}]
        for dx, dy in FINGER_DIRS:
            for seg_i in range(4):
                reach = 0.4 + 0.45 * (seg_i + 1)
                hpts.append({"x": _round5(palmX + dx * HAND_SCALE * reach), "y": _round5(palmY + dy * HAND_SCALE * reach), "z": 0})
        palm_idx = [0, 5, 9, 13, 17]
        px = sum(p["x"] for p in [hpts[i] for i in palm_idx]) / len(palm_idx)
        py = sum(p["y"] for p in [hpts[i] for i in palm_idx]) / len(palm_idx)
        palm = {"x": _round5(px), "y": _round5(py), "z": 0}

        # Velocity (per second at 30 Hz fixed grid, matching Airball's normalized coordinate convention)
        vel_gain = float(seg.get("vel_gain", 1.55))
        palm_arr = np.array([px, py])
        wrist_arr = np.array([wx, wy])
        if self._prev_palm is None:
            vp = np.zeros(2)
            vw = np.zeros(2)
        else:
            vp = (palm_arr - self._prev_palm) * 30.0 * vel_gain
            vw = (wrist_arr - self._prev_wrist) * 30.0 * vel_gain
        self._prev_palm, self._prev_wrist = palm_arr, wrist_arr
        self._ema_v = 0.5 * vp + 0.5 * self._ema_v
        self._ema_vw = 0.5 * vw + 0.5 * self._ema_vw
        vxP, vyP = round(float(self._ema_v[0]), 4), round(float(self._ema_v[1]), 4)
        vxW, vyW = round(float(self._ema_vw[0]), 4), round(float(self._ema_vw[1]), 4)
        elbow_ang = round(_angle_deg(S[sh_i, :2], S[el_i, :2], S[wr_i, :2]), 2)
        pose_conf = round(float(np.clip(np.mean(vis[[11, 12, 13, 14, 15, 16]]), 0.55, 0.97)), 3)

        pose_lm = [
            {"id": i, "name": POSE_NAMES[i], "x": round(float(S[i, 0]), 5), "y": round(float(S[i, 1]), 5),
             "z": round(float(S[i, 2]), 5), "visibility": round(float(vis[i]), 4)}
            for i in range(33)
        ]
        hand_lm = [{**p, "id": i, "name": f"hand_{i}"} for i, p in enumerate(hpts)]
        hand_feat = {
            "source": "hand",
            "confidence": 0.93,
            "wrist": {"x": _round5(wx), "y": _round5(wy), "z": 0},
            "anchor": {**palm, "source": "palm_center"},
            "wrist_velocity_2d": [vxW, vyW],
            "palm_velocity_2d": [vxP, vyP],
            "elbow_angle_deg": elbow_ang,
            "hand_open_score": 0.72,
        }
        self._frame_id += 1
        g_near = min(sd["g0"] + idx, sd["g0"] + len(ts) - 1)
        ml = sd["ml_by_g"].get(g_near)
        return {
            "schema_version": "2.0",
            "type": "landmarks",
            "simulated": True,
            "frame_id": self._frame_id,
            "capture_timestamp_ms": int(time.time() * 1000),
            "image": {"width": 1280, "height": 720, "mirrored": False},
            "tracking": {
                "person_detected": True,
                "pose_confidence": pose_conf,
                "left_hand_detected": dom == "Left",
                "right_hand_detected": dom == "Right",
                "left_hand_confidence": 0.93 if dom == "Left" else 0,
                "right_hand_confidence": 0.93 if dom == "Right" else 0,
            },
            "pose_landmarks": pose_lm,
            "hands": [{"handedness": dom, "confidence": 0.93, "landmarks": hand_lm, "palm_center": palm}],
            "features": {
                "dominant_hand": dom,
                "dominant_source": "hand",
                "wrist_velocity_2d": [vxW, vyW],
                "palm_velocity_2d": [vxP, vyP],
                "elbow_angle_deg": elbow_ang,
                "hand_open_score": 0.72,
                "hand_confidence": 0.93,
                "pose_confidence": pose_conf,
                "anchor_2d": {**palm},
                "hands": {dom: hand_feat},
            },
            "metrics": {"capture_fps": 30, "inference_ms": 0, "dropped_frames": 0, "simulated": True},
            "replay": {
                "vid": str(seg["vid"]),
                "t": round(t, 3),
                "label": seg.get("label", ""),
                "note": seg.get("note", ""),
                "seg_idx": self.seg_idx,
                "seg_count": len(self.segments),
                "dominant": dom,
                "vx_palm": vxP,
                "vy_palm": vyP,
                "elbow_angle_deg": elbow_ang,
            },
            "ml": ml,
        }

    async def run(self) -> None:
        loop = asyncio.get_running_loop()
        next_tick = loop.time()
        while True:
            next_tick += 1.0 / 30.0
            seg = self.segments[self.seg_idx]
            self.play_t += 1.0 / 30.0
            if self.play_t > float(seg["t1"]):
                self.seg_idx = (self.seg_idx + 1) % len(self.segments)
                seg = self.segments[self.seg_idx]
                self.play_t = float(seg["t0"])
                self._smoothed = None
                self._prev_palm = None
                self._prev_wrist = None
            if self.clients:
                msg = self._make_frame(seg)
                if msg is not None:
                    raw = json.dumps(msg, ensure_ascii=False)
                    dead = []
                    for ws in list(self.clients):
                        try:
                            await ws.send_text(raw)
                        except Exception:  # noqa: BLE001
                            dead.append(ws)
                    for ws in dead:
                        self.clients.discard(ws)
            delay = next_tick - loop.time()
            if delay > 0:
                await asyncio.sleep(delay)
            else:
                next_tick = loop.time()
                await asyncio.sleep(0)

    async def ws_endpoint(self, ws: WebSocket) -> None:
        await ws.accept()
        self.clients.add(ws)
        # Send current state snapshot / hello
        try:
            await ws.send_text(json.dumps({"type": "replay_hello", "segments": self.segments}, ensure_ascii=False))
        except Exception:  # noqa: BLE001
            pass
        if self.task is None or self.task.done():
            self.task = asyncio.create_task(self.run())
        try:
            while True:
                raw = await ws.receive_text()
                try:
                    cmd = json.loads(raw)
                except Exception:  # noqa: BLE001
                    continue
                if isinstance(cmd, dict) and cmd.get("cmd") == "set_segments":
                    try:
                        self.set_segments(cmd.get("segments") or [])
                    except Exception:  # noqa: BLE001
                        pass
                elif isinstance(cmd, dict) and cmd.get("cmd") == "set_index":
                    try:
                        idx = int(cmd.get("index", 0)) % len(self.segments)
                        self.seg_idx = idx
                        self.play_t = float(self.segments[idx]["t0"])
                        self._smoothed = None
                        self._prev_palm = None
                    except Exception:  # noqa: BLE001
                        pass
        except WebSocketDisconnect:
            pass
        except Exception:  # noqa: BLE001
            pass
        finally:
            self.clients.discard(ws)
