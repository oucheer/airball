"""Local desktop dashboard for training & visually evaluating the web-video pose classifier.

Run with the project venv python:
    .venv/Scripts/python.exe -u data/web_pose_tools/train_dashboard_server.py

Opens an interactive page at http://127.0.0.1:8772 showing:
  1) Live training stages, logs, and epoch-by-epoch MLP loss / metric curves.
  2) Final quality metrics, confusion matrix, and per-class precision/recall.
  3) Original validation videos with synchronized skeleton overlay + live model
     predictions and confidence bars, plus one-click jump to misclassified windows.
"""
from __future__ import annotations

import json
import sys
import threading
import time
import warnings
from pathlib import Path
from typing import Any

import joblib
import mimetypes
import numpy as np
import uvicorn
import httpx
from fastapi import FastAPI, WebSocket
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from sklearn.ensemble import ExtraTreesClassifier, RandomForestClassifier
from sklearn.exceptions import ConvergenceWarning
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score
from sklearn.model_selection import GroupKFold, cross_val_predict
from sklearn.neural_network import MLPClassifier
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))

import build_and_train as bt  # noqa: E402
from train_dashboard_server_common import prepare_window  # noqa: E402
from replay_stream import ReplayHub  # noqa: E402

HUB = ReplayHub()

RAW_DIR = ROOT / "data" / "web_videos" / "raw"
SEQ_DIR = ROOT / "data" / "web_videos" / "seq"
OUT_DIR = ROOT / "data" / "web_action_dataset_v1"
PORT = 8772

LABEL_ZH = {"idle": "静止/站立", "dribble": "运球", "shoot": "投篮", "distract": "干扰/持球把玩"}

app = FastAPI(title="Airball Web-Video Training Dashboard")

STATE: dict[str, Any] = {
    "status": "idle",
    "stage": "等待开始",
    "progress": 0.0,
    "logs": [],
    "epochs": [],
    "result": None,
    "run_id": 0,
    "started_at": None,
    "finished_at": None,
}
LOCK = threading.Lock()
TRAIN_THREAD: threading.Thread | None = None
DEMO_CACHE: dict[str, dict[str, Any]] = {}


def log(msg: str) -> None:
    with LOCK:
        STATE["logs"].append({"t": round(time.time(), 2), "text": msg})


def set_stage(stage: str, progress: float) -> None:
    with LOCK:
        STATE["stage"] = stage
        STATE["progress"] = round(progress, 1)
    log(f"[{progress:5.1f}%] {stage}")


def run_training() -> None:
    t_start_all = time.time()
    with LOCK:
        STATE["status"] = "training"
        STATE["logs"] = []
        STATE["epochs"] = []
        STATE["result"] = None
        STATE["started_at"] = time.time()
        STATE["finished_at"] = None
        STATE["run_id"] += 1

    try:
        set_stage("阶段 1/5：读取网上视频 33 点骨骼序列，按人工核验区间切分 1.2s 滑窗", 2)
        time.sleep(0.6)
        samples, meta = bt.build_windows()
        train_s = [s for s in samples if s["split"] == "train"]
        val_s = [s for s in samples if s["split"] == "val"]
        train_actors = sorted(set(s["actor_group"] for s in train_s))
        val_actors = sorted(set(s["actor_group"] for s in val_s))
        log(f"基础滑窗完成：训练 {len(train_s)} 个（人物组 {len(train_actors)} 个），验证 {len(val_s)} 个（完全独立人物组 {len(val_actors)} 个）")
        for lab in bt.LABELS:
            nt = sum(1 for s in train_s if s["label"] == lab)
            nv = sum(1 for s in val_s if s["label"] == lab)
            log(f"  · 类别 {lab} ({LABEL_ZH[lab]})：训练 {nt} 窗口 / 验证 {nv} 窗口")
        set_stage("阶段 2/5：训练集水平镜像（左右关节互换）+ 高斯/尺度抖动数据增强", 16)
        time.sleep(0.6)

        X_train, y_train, g_train = bt.augment_train(samples)
        X_val = np.array([s["features"] for s in val_s])
        y_val = np.array([s["label"] for s in val_s])
        log(f"数据增强完成：训练矩阵 {X_train.shape[0]} × {X_train.shape[1]}（验证集保持原样不增强，防止指标虚高）")

        set_stage("阶段 3/5：训练随机森林、ExtraTrees、逻辑回归，并做按演员分组交叉验证", 26)
        models: dict[str, Any] = {
            "random_forest": RandomForestClassifier(n_estimators=500, max_features="sqrt", class_weight="balanced_subsample", random_state=42, n_jobs=2),
            "extra_trees": ExtraTreesClassifier(n_estimators=500, max_features="sqrt", class_weight="balanced", random_state=42, n_jobs=2),
            "logreg": make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000, class_weight="balanced")),
        }
        results: dict[str, dict[str, Any]] = {}
        fitted: dict[str, Any] = {}
        for idx, (name, clf) in enumerate(models.items()):
            t0 = time.time()
            log(f"开始训练 {name} ...")
            clf.fit(X_train, y_train)
            pred = clf.predict(X_val)
            acc = accuracy_score(y_val, pred)
            mf1 = f1_score(y_val, pred, average="macro", zero_division=0)
            gkf = GroupKFold(n_splits=min(4, len(set(g_train))))
            cv_pred = cross_val_predict(clf, X_train, y_train, groups=g_train, cv=gkf)
            cv_mf1 = f1_score(y_train, cv_pred, average="macro", zero_division=0)
            results[name] = {
                "val_accuracy": round(float(acc), 4),
                "val_macro_f1": round(float(mf1), 4),
                "train_actor_group_cv_macro_f1": round(float(cv_mf1), 4),
                "val_confusion_matrix": confusion_matrix(y_val, pred, labels=bt.LABELS).tolist(),
                "fit_seconds": round(time.time() - t0, 2),
            }
            fitted[name] = clf
            log(f"完成 {name}（{time.time()-t0:.1f}s）：验证准确率 {acc:.3f}，macro-F1 {mf1:.3f}，按演员CV macro-F1 {cv_mf1:.3f}")
            with LOCK:
                STATE["progress"] = 28 + (idx + 1) * 5

        # Stage 4: MLP epoch-by-epoch training for live curve
        set_stage("阶段 4/5：训练神经网络 MLP（40 轮），实时绘制 Loss 与验证集曲线", 48)
        mlp = MLPClassifier(
            hidden_layer_sizes=(128, 64), activation="relu", alpha=0.002,
            learning_rate_init=0.003, batch_size=32, random_state=42, max_iter=1,
        )
        t_mlp0 = time.time()
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", ConvergenceWarning)
            for ep in range(1, 41):
                if ep == 1:
                    mlp.partial_fit(X_train, y_train, classes=np.array(bt.LABELS))
                else:
                    mlp.partial_fit(X_train, y_train)
                loss_val = float(getattr(mlp, "loss_", float("nan")))
                tr_acc = float(accuracy_score(y_train, mlp.predict(X_train)))
                vp = mlp.predict(X_val)
                va = float(accuracy_score(y_val, vp))
                vmf1 = float(f1_score(y_val, vp, average="macro", zero_division=0))
                with LOCK:
                    STATE["epochs"].append({
                        "epoch": ep,
                        "loss": round(loss_val, 4),
                        "train_acc": round(tr_acc, 4),
                        "val_acc": round(va, 4),
                        "val_macro_f1": round(vmf1, 4),
                    })
                    STATE["progress"] = round(48 + ep / 40 * 30, 1)
                if ep % 5 == 0 or ep == 1:
                    log(f"MLP Epoch {ep:2d}/40：loss={loss_val:.4f}，训练 acc={tr_acc:.3f}，验证 acc={va:.3f}，验证 macro-F1={vmf1:.3f}")
                time.sleep(0.12)

        vp = mlp.predict(X_val)
        gkf = GroupKFold(n_splits=min(4, len(set(g_train))))
        cv_pred = cross_val_predict(
            make_pipeline(StandardScaler(), MLPClassifier(hidden_layer_sizes=(128, 64), alpha=0.002, learning_rate_init=0.003, max_iter=200, random_state=42)),
            X_train, y_train, groups=g_train, cv=gkf,
        )
        cv_mf1 = f1_score(y_train, cv_pred, average="macro", zero_division=0)
        results["mlp"] = {
            "val_accuracy": round(float(accuracy_score(y_val, vp)), 4),
            "val_macro_f1": round(float(f1_score(y_val, vp, average="macro", zero_division=0)), 4),
            "train_actor_group_cv_macro_f1": round(float(cv_mf1), 4),
            "val_confusion_matrix": confusion_matrix(y_val, vp, labels=bt.LABELS).tolist(),
            "fit_seconds": round(time.time() - t_mlp0, 2),
        }
        fitted["mlp"] = mlp
        log(f"MLP 训练完成：验证准确率 {results['mlp']['val_accuracy']:.3f}，macro-F1 {results['mlp']['val_macro_f1']:.3f}")

        # Stage 5: select best & detailed evaluation
        set_stage("阶段 5/5：评选最佳模型，计算混淆矩阵、逐类指标、误判样本与视频时间轴预测", 84)
        best_name = max(models.keys() | results.keys(), key=lambda k: results[k]["val_macro_f1"])
        # deterministic tie-break: prefer random_forest on exact ties
        max_mf1 = max(results[k]["val_macro_f1"] for k in results)
        for cand in ["random_forest", "mlp", "extra_trees", "logreg"]:
            if abs(results[cand]["val_macro_f1"] - max_mf1) < 1e-9:
                best_name = cand
                break
        best_clf = fitted[best_name]
        log(f"最佳模型评选结果：{best_name}（验证 macro-F1 = {results[best_name]['val_macro_f1']:.3f}）")

        best_pred = best_clf.predict(X_val)
        best_probs = best_clf.predict_proba(X_val)
        cm = np.array(confusion_matrix(y_val, best_pred, labels=bt.LABELS))
        per_class = {}
        for i, lab in enumerate(bt.LABELS):
            tp = int(cm[i, i])
            support = int(cm[i].sum())
            fp = int(cm[:, i].sum() - tp)
            per_class[lab] = {
                "zh": LABEL_ZH[lab],
                "val_samples": support,
                "correct": tp,
                "precision": round(tp / (tp + fp), 3) if (tp + fp) else 0.0,
                "recall": round(tp / support, 3) if support else 0.0,
            }

        non_overlap_idx, last_end = [], {}
        for i, s in enumerate(val_s):
            if s["t_start"] >= last_end.get(s["interval_id"], -1.0) - 1e-6:
                non_overlap_idx.append(i)
                last_end[s["interval_id"]] = s["t_end"]
        non_overlap_idx = np.array(non_overlap_idx, dtype=int)
        no_pred = best_clf.predict(X_val[non_overlap_idx])
        no_acc = float(accuracy_score(y_val[non_overlap_idx], no_pred))
        no_mf1 = float(f1_score(y_val[non_overlap_idx], no_pred, average="macro", zero_division=0))

        # Per-interval validation breakdown
        by_iv: dict[str, list[int]] = {}
        for i, s in enumerate(val_s):
            by_iv.setdefault(s["interval_id"], []).append(i)
        val_by_interval = []
        for iv in meta["intervals"]:
            if iv["split"] != "val":
                continue
            idxs = by_iv.get(iv["interval_id"], [])
            if not idxs:
                continue
            p = best_clf.predict(X_val[idxs])
            val_by_interval.append({
                "interval_id": iv["interval_id"],
                "clip_id": f"mixkit_{iv['clip']}",
                "label": iv["label"],
                "zh": LABEL_ZH[iv["label"]],
                "t": iv["t"],
                "windows": len(idxs),
                "correct": int((p == iv["label"]).sum()),
                "pred_dist": {lab: int((p == lab).sum()) for lab in bt.LABELS},
                "note": iv["note"],
            })

        # Misclassified windows with confidence
        mistakes = []
        for i, s in enumerate(val_s):
            if best_pred[i] != s["label"]:
                cls_idx = list(best_clf.classes_).index(best_pred[i])
                mistakes.append({
                    "window_id": s["window_id"],
                    "clip_id": s["clip_id"],
                    "vid": s["clip_id"].replace("mixkit_", ""),
                    "true": s["label"],
                    "true_zh": LABEL_ZH[s["label"]],
                    "pred": best_pred[i],
                    "pred_zh": LABEL_ZH[best_pred[i]],
                    "conf": round(float(best_probs[i][cls_idx]), 3),
                    "t_start": s["t_start"],
                    "t_end": s["t_end"],
                })
        log(f"验证集共 {len(val_s)} 个窗口，判错 {len(mistakes)} 个；不重叠子集（{len(non_overlap_idx)} 窗）macro-F1 = {no_mf1:.3f}")

        # Save best model & metadata (same contract as build_and_train.py)
        joblib.dump(best_clf, OUT_DIR / "action_classifier.joblib")
        (OUT_DIR / "windows.jsonl").write_text("\n".join(json.dumps(s, ensure_ascii=False) for s in samples) + "\n", encoding="utf-8")
        manifest = {
            "dataset_version": "web_action_dataset_v1",
            "created_at": __import__("datetime").datetime.now().isoformat(),
            "source_license": "Mixkit Stock Video Free License (https://mixkit.co/license/)",
            "pose_extractor": "MediaPipe PoseLandmarker pose_landmarker_lite.task (33 landmarks, ~10 Hz offline IMAGE mode)",
            "labels": bt.LABELS,
            "window_spec": meta,
            "split_policy": "By actor_group (zero actor overlap). Val stride 0.3s overlaps adjacent windows; non-overlapping subset also reported.",
            "augmentation_train_only": "horizontal mirror (L/R swap), Gaussian xy jitter sigma=0.025, scale jitter 0.94-1.06, plus clean copy",
            "base_window_counts": {lab: {"train": sum(1 for s in train_s if s["label"] == lab), "val": sum(1 for s in val_s if s["label"] == lab)} for lab in bt.LABELS},
            "feature_dim": len(samples[0]["features"]),
            "best_model": best_name,
            "metrics": results,
            "best_model_per_class_val": per_class,
            "non_overlapping_val": {"samples": len(non_overlap_idx), "accuracy": round(no_acc, 4), "macro_f1": round(no_mf1, 4)},
            "val_by_interval": val_by_interval,
            "limitations": [
                "Small web-video prototype dataset; few distinct source actors per class.",
                "Dribble training windows come from a single actor (mixkit_2272), which makes single-actor-held-out CV folds lack dribble examples.",
                "Web videos have real balls and are unmirrored; Airball webcam is mirrored without a ball.",
                "Offline 33-point pose classifier; not yet wired into Airball's real-time Hand-21-based state machine.",
            ],
        }
        (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

        # Precompute demo timeline predictions for all labeled clips so playback is instant (batched)
        t_demo0 = time.time()
        DEMO_CACHE.clear()
        clip_vids = sorted(set(i[0] for i in bt.INTERVALS), key=lambda v: int(v))
        for ci, vid in enumerate(clip_vids):
            _get_demo_data(vid, best_clf)
            with LOCK:
                STATE["progress"] = round(88 + (ci + 1) / len(clip_vids) * 11, 1)
        log(f"已批量预计算 {len(clip_vids)} 段原视频的逐帧骨骼叠加与动作预测时间轴（耗时 {time.time()-t_demo0:.1f}s），可直接播放验收")

        result_payload = {
            "best_model": best_name,
            "val_accuracy": results[best_name]["val_accuracy"],
            "val_macro_f1": results[best_name]["val_macro_f1"],
            "non_overlapping": {"samples": int(len(non_overlap_idx)), "accuracy": round(no_acc, 4), "macro_f1": round(no_mf1, 4)},
            "base_counts": {lab: {"train": sum(1 for s in train_s if s["label"] == lab), "val": sum(1 for s in val_s if s["label"] == lab)} for lab in bt.LABELS},
            "train_actors": train_actors,
            "val_actors": val_actors,
            "total_seconds": round(time.time() - t_start_all, 1),
            "models": results,
            "labels": bt.LABELS,
            "label_zh": LABEL_ZH,
            "confusion_matrix": cm.tolist(),
            "per_class": per_class,
            "val_by_interval": val_by_interval,
            "mistakes": mistakes,
            "model_file": str((OUT_DIR / "action_classifier.joblib").resolve()),
        }
        with LOCK:
            STATE["result"] = result_payload
            STATE["status"] = "done"
            STATE["stage"] = "训练完成！下方可查看指标并播放验证集视频验收质量"
            STATE["progress"] = 100.0
            STATE["finished_at"] = time.time()
        log(f"全部完成，总耗时 {result_payload['total_seconds']}s。模型已保存至 {result_payload['model_file']}")
    except Exception as exc:  # noqa: BLE001
        import traceback
        traceback.print_exc()
        with LOCK:
            STATE["status"] = "error"
            STATE["stage"] = f"训练出错：{exc}"
            log(f"[ERROR] {exc}")


def _get_demo_data(vid: str, clf: Any | None = None) -> dict[str, Any]:
    if vid in DEMO_CACHE and clf is None:
        return DEMO_CACHE[vid]
    if clf is None:
        clf = joblib.load(OUT_DIR / "action_classifier.joblib")
    seq_path = SEQ_DIR / f"mixkit_{vid}.json"
    data = json.loads(seq_path.read_text(encoding="utf-8"))
    frames = data["frames"]
    fps = float(data.get("fps", 24.0))
    intervals = [
        {"t0": iv[2], "t1": iv[3], "label": iv[1], "zh": LABEL_ZH[iv[1]], "split": iv[4], "note": iv[6], "actor": iv[5]}
        for iv in bt.INTERVALS if iv[0] == vid
    ]

    # Batch feature extraction & batch inference (avoid per-sample joblib dispatch overhead)
    pending = []  # list of (k, frame_dict, feature_vec)
    for k, f in enumerate(frames):
        if k < bt.WINDOW - 1:
            continue
        prep = prepare_window(frames[k - bt.WINDOW + 1 : k + 1])
        if prep is None:
            continue
        norm_seq, hips = prep
        pending.append((k, f, bt.extract_features(norm_seq, hips)))

    preds = []
    if pending:
        X_batch = np.array([p[2] for p in pending], dtype=np.float64)
        batch_pred = clf.predict(X_batch)
        batch_proba = clf.predict_proba(X_batch)
        classes = [str(c) for c in clf.classes_]
        for idx_p, (k, f, _) in enumerate(pending):
            t = float(f["t"])
            pred = str(batch_pred[idx_p])
            prob_arr = batch_proba[idx_p]
            probs = {c: round(float(prob_arr[ci]), 4) for ci, c in enumerate(classes)}
            gt = None
            for iv in intervals:
                if iv["t0"] - 1e-6 <= t <= iv["t1"] + 1e-6:
                    gt = iv["label"]
                    break
            preds.append({"t": round(t, 3), "frame_index": f.get("frame_index", k), "pred": pred, "probs": probs, "gt": gt})

    out = {
        "vid": vid,
        "clip_id": f"mixkit_{vid}",
        "title": data.get("title", ""),
        "license": data.get("license", "Mixkit Stock Video Free License"),
        "duration": data.get("duration_sec", 10.0),
        "fps": fps,
        "sample_hz": data.get("sample_hz", 10),
        "intervals": intervals,
        "frames": [
            {
                "t": round(float(f["t"]), 3),
                "fi": f.get("frame_index", idx),
                "det": bool(f["detected"]),
                "p": [[round(pt[0], 4), round(pt[1], 4)] for pt in f["pose"]] if (f["detected"] and f["pose"]) else None,
            }
            for idx, f in enumerate(frames)
        ],
        "preds": preds,
    }
    DEMO_CACHE[vid] = out
    return out


app.mount(
    "/airball",
    StaticFiles(directory=str(ROOT / "desktop-client" / "web"), html=True),
    name="airball",
)


@app.get("/", response_class=HTMLResponse)
def index() -> HTMLResponse:
    return HTMLResponse(PAGE_HTML)


@app.get("/favicon.ico")
def favicon():
    return Response(status_code=204)


@app.get("/api/client-config")
def api_client_config() -> JSONResponse:
    return JSONResponse({
        "version": "2.0-dashboard",
        "visionHttp": "http://127.0.0.1:8765",
        "visionWs": "ws://127.0.0.1:8765/v1/landmarks",
        "dataDir": str(ROOT / "data"),
        "logDir": str(ROOT / "logs"),
    })


@app.post("/api/camera/start")
def api_camera_start() -> JSONResponse:
    try:
        with httpx.Client(trust_env=False, timeout=20.0) as client:
            r = client.post("http://127.0.0.1:8765/v1/camera/start", json={})
            return JSONResponse(r.json(), status_code=r.status_code)
    except Exception as exc:  # noqa: BLE001
        return JSONResponse({"ok": False, "error": str(exc)}, status_code=502)


@app.post("/api/camera/stop")
def api_camera_stop() -> JSONResponse:
    try:
        with httpx.Client(trust_env=False, timeout=10.0) as client:
            r = client.post("http://127.0.0.1:8765/v1/camera/stop", json={})
            return JSONResponse(r.json(), status_code=r.status_code)
    except Exception as exc:  # noqa: BLE001
        return JSONResponse({"ok": False, "error": str(exc)}, status_code=502)


@app.websocket("/ws/replay_pose")
async def ws_replay_pose(ws: WebSocket):
    await HUB.ws_endpoint(ws)


@app.get("/api/state")
def api_state() -> JSONResponse:
    with LOCK:
        payload = {
            "status": STATE["status"],
            "stage": STATE["stage"],
            "progress": STATE["progress"],
            "logs": STATE["logs"][-120:],
            "epochs": STATE["epochs"],
            "result": STATE["result"],
            "run_id": STATE["run_id"],
            "total_seconds": STATE["result"]["total_seconds"] if STATE["result"] else None,
        }
    return JSONResponse(payload)


@app.post("/api/train")
def api_train() -> JSONResponse:
    global TRAIN_THREAD
    with LOCK:
        if STATE["status"] == "training":
            return JSONResponse({"ok": False, "msg": "训练正在进行中"})
        TRAIN_THREAD = threading.Thread(target=run_training, daemon=True)
        TRAIN_THREAD.start()
    return JSONResponse({"ok": True})


@app.get("/api/demo/{vid}")
def api_demo(vid: str) -> JSONResponse:
    if not vid.isdigit():
        return JSONResponse({"error": "invalid vid"}, status_code=400)
    try:
        data = _get_demo_data(vid)
        return JSONResponse(data)
    except FileNotFoundError:
        return JSONResponse({"error": "sequence not found"}, status_code=404)


@app.get("/media/{vid}.mp4")
def media(vid: str, range_header: str | None = None):
    if not vid.isdigit():
        return JSONResponse({"error": "invalid vid"}, status_code=400)
    path = RAW_DIR / f"mixkit_{vid}.mp4"
    if not path.exists():
        return JSONResponse({"error": "video not found"}, status_code=404)
    file_size = path.stat().st_size
    media_type = mimetypes.guess_type(str(path))[0] or "video/mp4"

    # Parse Range from raw request header via starlette Request if needed
    return FileResponse(path, media_type=media_type, filename=f"mixkit_{vid}.mp4")


from fastapi import Request


@app.middleware("http")
async def range_support_middleware(request: Request, call_next):
    """Add HTTP Range support for local MP4 streaming (needed for <video> seeking in Edge)."""
    if request.url.path.startswith("/media/") and request.headers.get("range"):
        vid = request.url.path[len("/media/"):-len(".mp4")]
        if vid.isdigit():
            path = RAW_DIR / f"mixkit_{vid}.mp4"
            if path.exists():
                size = path.stat().st_size
                rng = request.headers["range"].replace("bytes=", "").split("-")
                start = int(rng[0]) if rng[0] else 0
                end = int(rng[1]) if len(rng) > 1 and rng[1] else size - 1
                end = min(end, size - 1)
                length = end - start + 1

                def iterfile():
                    with path.open("rb") as f:
                        f.seek(start)
                        remaining = length
                        while remaining > 0:
                            chunk = f.read(min(1024 * 256, remaining))
                            if not chunk:
                                break
                            remaining -= len(chunk)
                            yield chunk

                return Response(
                    content=b"".join(iterfile()),
                    status_code=206,
                    media_type="video/mp4",
                    headers={
                        "Content-Range": f"bytes {start}-{end}/{size}",
                        "Accept-Ranges": "bytes",
                        "Content-Length": str(length),
                    },
                )
    return await call_next(request)


PAGE_HTML = r"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>Airball · 网上视频动作识别训练与质量验收台</title>
<style>
  :root {
    --bg: #f4f6fb; --card: #ffffff; --ink: #172033; --muted: #667085; --line: #e5e8f0;
    --brand: #2f5af5; --green: #12a150; --red: #e5484d; --orange: #f76b15; --purple: #8e4ec6;
    --idle: #4e6b8a; --dribble: #f76b15; --shoot: #e5484d; --distract: #8e4ec6;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "Segoe UI", "Microsoft YaHei", system-ui, sans-serif; background: var(--bg); color: var(--ink); }
  header { position: sticky; top: 0; z-index: 20; background: rgba(255,255,255,.96); backdrop-filter: blur(8px); border-bottom: 1px solid var(--line); padding: 14px 24px; }
  .head-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; max-width: 1480px; margin: 0 auto; }
  h1 { font-size: 19px; margin: 0 0 4px 0; }
  .sub { font-size: 12px; color: var(--muted); }
  .btn { border: none; background: var(--brand); color: #fff; padding: 9px 16px; border-radius: 8px; font-size: 13px; cursor: pointer; font-weight: 600; }
  .btn:disabled { background: #a5b6f8; cursor: not-allowed; }
  .btn.ghost { background: #eef2ff; color: var(--brand); }
  .badge { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; color: #fff; }
  .bar-wrap { max-width: 1480px; margin: 10px auto 0; background: #e9edf6; height: 8px; border-radius: 99px; overflow: hidden; }
  .bar { height: 100%; background: linear-gradient(90deg,#2f5af5,#00b4d8); width: 0%; transition: width .25s ease; }
  .stage-line { max-width: 1480px; margin: 8px auto 0; display: flex; justify-content: space-between; font-size: 13px; color: var(--brand); font-weight: 600; }
  main { max-width: 1480px; margin: 18px auto 60px; padding: 0 24px; }
  .grid { display: grid; gap: 16px; }
  .g2 { grid-template-columns: 1.05fr 1.3fr; }
  .g4 { grid-template-columns: repeat(4, 1fr); }
  @media (max-width: 1100px) { .g2, .g4 { grid-template-columns: 1fr; } }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 16px 18px; box-shadow: 0 2px 8px rgba(20,30,60,.03); margin-bottom: 16px; }
  .card h2 { font-size: 15px; margin: 0 0 10px 0; display: flex; align-items: center; justify-content: space-between; }
  .card h2 span.tag { font-size: 12px; color: var(--muted); font-weight: 400; }
  #logBox { height: 245px; overflow-y: auto; background: #101726; color: #c8d6f2; font-family: Consolas, monospace; font-size: 12px; padding: 12px; border-radius: 8px; line-height: 1.65; }
  #logBox .err { color: #ff8589; }
  .kpi { text-align: center; padding: 6px; }
  .kpi .num { font-size: 28px; font-weight: 800; color: var(--brand); }
  .kpi .lab { font-size: 12px; color: var(--muted); margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; }
  th { background: #f8f9fc; color: var(--muted); font-weight: 600; font-size: 12px; }
  tr.best td { background: #eefbf3; font-weight: 700; }
  .cm-cell { text-align: center; font-weight: 700; border-radius: 4px; }
  .chip { display: inline-block; padding: 3px 8px; border-radius: 6px; font-size: 12px; font-weight: 700; color: #fff; }
  .c-idle { background: var(--idle); } .c-dribble { background: var(--dribble); } .c-shoot { background: var(--shoot); } .c-distract { background: var(--distract); }
  .chip-none { background: #98a2b3; }
  .video-wrap { position: relative; width: 100%; background: #000; border-radius: 10px; overflow: hidden; aspect-ratio: 16/9; }
  video { width: 100%; height: 100%; display: block; object-fit: contain; }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .pred-hud { position: absolute; top: 12px; right: 12px; background: rgba(10,16,30,.82); color: #fff; padding: 10px 14px; border-radius: 10px; min-width: 210px; backdrop-filter: blur(4px); }
  .pred-hud .big { font-size: 20px; font-weight: 800; margin-bottom: 4px; }
  .pred-hud .gt { font-size: 12px; color: #cbd5e1; margin-bottom: 8px; }
  .p-row { display: flex; align-items: center; gap: 6px; font-size: 11px; margin: 3px 0; }
  .p-bar { flex: 1; height: 6px; background: rgba(255,255,255,.15); border-radius: 4px; overflow: hidden; }
  .p-fill { height: 100%; }
  .timeline { position: relative; height: 28px; background: #eef1f7; border-radius: 6px; margin-top: 10px; overflow: hidden; cursor: pointer; }
  .tl-seg { position: absolute; top: 0; height: 100%; font-size: 11px; font-weight: 700; color: #fff; display: flex; align-items: center; justify-content: center; opacity: .85; border-right: 1px solid rgba(255,255,255,.5); }
  .tl-cursor { position: absolute; top: 0; width: 2px; height: 100%; background: #111; z-index: 5; }
  .seg-btns { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
  .seg-btn { border: 1px solid var(--line); background: #f9fafc; border-radius: 8px; padding: 6px 10px; font-size: 12px; cursor: pointer; text-align: left; }
  .seg-btn:hover { border-color: var(--brand); background: #eef2ff; }
  .seg-btn.active { border-color: var(--brand); background: #e8eeff; font-weight: 700; }
  .seg-btn .m { font-size: 11px; color: var(--muted); display: block; margin-top: 2px; }
  .mistake-item { cursor: pointer; }
  .mistake-item:hover td { background: #fff5f5; }
  .note { font-size: 12px; color: var(--muted); line-height: 1.6; margin-top: 8px; }
  .muted { color: var(--muted); }
</style>
</head>
<body>
<header>
  <div class="head-row">
    <div>
      <h1>Airball · 网上视频动作识别训练与质量验收台</h1>
      <div class="sub">数据源：Mixkit 公开篮球素材（本地 MediaPipe 33 点骨骼） · 训练/验证按演员严格隔离（0 演员重叠） · 模型：RandomForest / ExtraTrees / LogReg / MLP</div>
    </div>
    <div style="display:flex;gap:10px;align-items:center;">
      <span id="statusBadge" class="badge" style="background:#667085;">初始化</span>
      <button class="btn ghost" onclick="document.getElementById('poseStageCard').scrollIntoView({behavior:'smooth'})">实时骨骼 &amp; 3D 动作姿态</button>
      <button id="retrainBtn" class="btn" onclick="startTrain()">重新训练</button>
    </div>
  </div>
  <div class="bar-wrap"><div id="pbar" class="bar"></div></div>
  <div class="stage-line"><span id="stageText">正在连接训练服务…</span><span id="pctText">0%</span></div>
</header>

<main>
  <!-- Live training process -->
  <div class="grid g2">
    <div class="card">
      <h2>训练过程实时日志 <span class="tag">数据切分 / 增强 / 各模型训练 / 保存</span></h2>
      <div id="logBox"><div class="muted">等待日志输出…</div></div>
    </div>
    <div class="card">
      <h2>神经网络（MLP）逐轮训练曲线 <span id="epochInfo" class="tag">尚未开始</span></h2>
      <svg id="curveSvg" viewBox="0 0 640 245" style="width:100%;height:245px;background:#fafbfe;border-radius:8px;"></svg>
      <div class="note">
        <span style="color:#e5484d;font-weight:700;">━</span> 训练 Loss（越低越好，左轴） &nbsp;&nbsp;
        <span style="color:#12a150;font-weight:700;">━</span> 验证集准确率 acc（右轴 0~1） &nbsp;&nbsp;
        <span style="color:#2f5af5;font-weight:700;">━</span> 验证集 macro-F1（右轴 0~1，对 4 类等权，不受多数类抬高）
      </div>
    </div>
  </div>

  <!-- Live skeleton & Airball native 3D posture -->
  <div class="card" id="poseStageCard">
    <h2>实时骨骼 &amp; Airball 前端动作姿态联动
      <span class="tag">左：Airball 原生 3D 训练馆（07 号球员骨骼驱动 + 篮球物理） · 右：同步 30Hz 实时骨骼与模型预测</span>
    </h2>
    <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px;">
      <span style="font-size:12px;font-weight:700;color:#667085;">驱动源：</span>
      <button id="btnSrcReplay" class="btn" style="padding:6px 12px;font-size:12px;" onclick="switchSource('replay')">网上视频骨骼实时回放</button>
      <button id="btnSrcCam" class="btn ghost" style="padding:6px 12px;font-size:12px;" onclick="switchSource('webcam')">本机摄像头实时骨骼</button>
      <span style="margin:0 6px;color:#d0d5dd;">|</span>
      <button class="btn ghost seg-preset" data-p="demo" style="padding:6px 10px;font-size:12px;" onclick="applyPreset('demo')">混合循环（运球→投篮）</button>
      <button class="btn ghost seg-preset" data-p="2288" style="padding:6px 10px;font-size:12px;" onclick="applyPreset('2288')">验证集·跳投 2288</button>
      <button class="btn ghost seg-preset" data-p="746" style="padding:6px 10px;font-size:12px;" onclick="applyPreset('746')">验证集·正面投篮 746</button>
      <button class="btn ghost seg-preset" data-p="2272" style="padding:6px 10px;font-size:12px;" onclick="applyPreset('2272')">连续运球 2272</button>
      <button class="btn ghost seg-preset" data-p="13846" style="padding:6px 10px;font-size:12px;" onclick="applyPreset('13846')">静止对照 13846</button>
      <button class="btn ghost" style="margin-left:auto;padding:6px 12px;font-size:12px;" onclick="openAirballPopout()">弹出 3D 训练馆大窗口 ↗</button>
    </div>

    <div id="liveGrid" style="display:grid;grid-template-columns:1.4fr 1fr;gap:16px;">
      <div>
        <div style="position:relative;border-radius:10px;overflow:hidden;background:#0d1117;">
          <iframe id="airballFrame" src="/airball/index.html?replay_ws=ws://127.0.0.1:8772/ws/replay_pose"
                  style="width:100%;height:540px;border:0;display:block;" allow="autoplay"></iframe>
        </div>
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:10px;">
          <div style="background:#f4f6fb;border-radius:8px;padding:8px;text-align:center;">
            <div style="font-size:11px;color:#667085;">Airball 状态机</div>
            <div id="abState" style="font-size:14px;font-weight:800;color:#2f5af5;margin-top:2px;">加载中…</div>
          </div>
          <div style="background:#f4f6fb;border-radius:8px;padding:8px;text-align:center;">
            <div style="font-size:11px;color:#667085;">投篮 / 命中</div>
            <div id="abShots" style="font-size:15px;font-weight:800;color:#e5484d;margin-top:2px;">0 / 0</div>
          </div>
          <div style="background:#f4f6fb;border-radius:8px;padding:8px;text-align:center;">
            <div style="font-size:11px;color:#667085;">Airball 识别运球</div>
            <div id="abDribbles" style="font-size:15px;font-weight:800;color:#f76b15;margin-top:2px;">0 次</div>
          </div>
          <div style="background:#f4f6fb;border-radius:8px;padding:8px;text-align:center;">
            <div style="font-size:11px;color:#667085;">3D 渲染帧率</div>
            <div id="abFps" style="font-size:15px;font-weight:800;color:#12a150;margin-top:2px;">--</div>
          </div>
        </div>
        <div id="abEvents" class="note" style="font-family:Consolas,monospace;min-height:36px;">Airball 事件日志加载中…</div>
      </div>

      <div>
        <div style="position:relative;">
          <canvas id="liveSkel" style="position:relative;inset:auto;width:100%;height:295px;display:block;background:#101726;border-radius:10px;pointer-events:auto;"></canvas>
          <div style="position:absolute;top:10px;left:12px;color:#9fb3d1;font-size:11px;font-weight:600;" id="skelSourceLabel">视频骨骼实时回放 (30 Hz)</div>
          <div style="position:absolute;top:10px;right:12px;color:#ffe14d;font-size:12px;font-weight:700;" id="skelReplayT">--</div>
        </div>
        <div style="margin-top:12px;padding:12px;border:1px solid var(--line);border-radius:10px;background:#fafbfe;">
          <div style="display:flex;justify-content:space-between;align-items:baseline;">
            <div style="font-size:12px;color:#667085;font-weight:700;">本组训练的分类模型 · 实时滑窗预测</div>
            <div id="mlLiveTag" class="chip chip-none">--</div>
          </div>
          <div id="mlLiveProbs" style="margin-top:8px;"></div>
          <div id="kinematicsLine" style="margin-top:8px;font-size:12px;color:#475467;font-family:Consolas,monospace;"></div>
        </div>
        <div class="note">
          说明：左图 07 号球员手臂姿态直接由 33 点骨骼计算；篮球的运球/投篮物理由 Airball 自带规则状态机驱动（基于手腕速度、向上位移与伸肘角度阈值），因此两者可能不完全同步，这正好能直观对比“规则触发”与“模型分类”的差异。模拟回放会带“模拟数据源”标识。
        </div>
      </div>
    </div>
  </div>

  <!-- Final quality summary -->
  <div id="resultSection" style="display:none;">
    <div class="grid g4" id="kpiRow"></div>

    <div class="card">
      <h2>4 个模型横向对比 <span class="tag">最终选验证 macro-F1 最高者保存</span></h2>
      <table id="modelTable"></table>
      <div class="note">注：“按演员分组交叉验证”把训练集里的某个演员整体留出测试；由于训练侧运球（dribble）只来自单个演员（mixkit_2272），留出该演员后折内完全没有运球样本，因此该值偏低属数据结构所致。真正的跨人物泛化请看上方验证集指标。</div>
    </div>

    <div class="grid g2">
      <div class="card">
        <h2>混淆矩阵（行 = 真实标签，列 = 预测标签）</h2>
        <div id="cmBox"></div>
      </div>
      <div class="card">
        <h2>各类精确率与召回率</h2>
        <div id="perClassBox"></div>
      </div>
    </div>

    <!-- Video quality verification -->
    <div class="card">
      <h2>最终质量直观验收：原视频实时骨骼叠加 + 模型动作预测
        <span class="tag">绿框文字 = 当前选中循环区间；右上角 HUD = 模型实时预测（每秒 10 次滑窗推理）</span>
      </h2>
      <div class="grid" style="grid-template-columns: 1.55fr 1fr; gap:16px;">
        <div>
          <div class="video-wrap">
            <video id="vid" controls muted playsinline preload="auto"></video>
            <canvas id="overlay"></canvas>
            <div class="pred-hud">
              <div class="big" id="hudPred">—</div>
              <div class="gt" id="hudGt">真实区间：—</div>
              <div id="hudProbs"></div>
            </div>
          </div>
          <div class="timeline" id="timeline" title="点击时间轴跳转"><div id="tlCursor" class="tl-cursor" style="left:0;"></div></div>
          <div class="note" id="vidMeta">正在加载视频与预测数据…</div>
          <div style="margin-top:8px;display:flex;gap:14px;align-items:center;font-size:12px;">
            <label><input type="checkbox" id="loopSeg" checked /> 循环播放选中区间</label>
            <label><input type="checkbox" id="showSkel" checked /> 显示骨骼叠加线</label>
            <button class="btn ghost" style="padding:4px 10px;font-size:12px;" onclick="togglePlay()">播放 / 暂停</button>
          </div>
        </div>
        <div>
          <div style="font-size:13px;font-weight:700;margin-bottom:6px;">选择要验收的片段（优先展示未见过演员验证集）</div>
          <div id="segList" style="max-height:430px;overflow-y:auto;padding-right:4px;"></div>
        </div>
      </div>
    </div>

    <div class="grid g2">
      <div class="card">
        <h2>逐区间验证表现 <span class="tag">点击行跳转视频</span></h2>
        <div style="max-height:330px;overflow-y:auto;"><table id="ivTable"></table></div>
      </div>
      <div class="card">
        <h2>判错样本（真实错误案例） <span class="tag" id="mistakeCount"></span></h2>
        <div id="mistakeBox" style="max-height:330px;overflow-y:auto;"></div>
      </div>
    </div>
  </div>
</main>

<script>
const COLORS = { idle: '#4e6b8a', dribble: '#f76b15', shoot: '#e5484d', distract: '#8e4ec6' };
const LABEL_ZH = { idle: '静止/站立', dribble: '运球', shoot: '投篮', distract: '干扰/持球把玩' };
let lastRunId = 0;
let lastStatus = '';
let currentVid = null;
let currentDemo = null;
let activeRange = null; // [t0, t1, label]
let predMap = new Map(); // t rounded*1000 -> pred obj

async function fetchState() {
  try {
    const r = await fetch('/api/state');
    const s = await r.json();
    renderState(s);
  } catch (e) {}
}
setInterval(fetchState, 400);
fetchState();

function renderState(s) {
  const pbar = document.getElementById('pbar');
  pbar.style.width = s.progress + '%';
  document.getElementById('pctText').textContent = s.progress.toFixed(1) + '%';
  document.getElementById('stageText').textContent = s.stage;
  const badge = document.getElementById('statusBadge');
  const btn = document.getElementById('retrainBtn');
  const map = { idle: ['等待训练', '#667085'], training: ['训练中…', '#2f5af5'], done: ['训练完成', '#12a150'], error: ['训练出错', '#e5484d'] };
  const m = map[s.status] || map.idle;
  badge.textContent = m[0]; badge.style.background = m[1];
  btn.disabled = (s.status === 'training');

  const lb = document.getElementById('logBox');
  lb.innerHTML = s.logs.map(l => '<div>' + escapeHtml(l.text) + '</div>').join('');
  lb.scrollTop = lb.scrollHeight;

  drawCurve(s.epochs);

  if (s.result && (s.run_id !== lastRunId || (lastStatus === 'training' && s.status === 'done'))) {
    renderResult(s.result);
  }
  lastRunId = s.run_id;
  lastStatus = s.status;
}

async function startTrain() {
  const r = await fetch('/api/train', { method: 'POST' });
  const j = await r.json();
  if (!j.ok) alert(j.msg || '无法启动');
  fetchState();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
}

function drawCurve(epochs) {
  const svg = document.getElementById('curveSvg');
  const W = 640, H = 245, padL = 44, padR = 44, padT = 20, padB = 34;
  const pw = W - padL - padR, ph = H - padT - padB;
  if (!epochs || epochs.length === 0) {
    svg.innerHTML = '<text x="320" y="125" text-anchor="middle" fill="#98a2b3" font-size="14">训练开始后此处实时绘制 Loss 与验证集准确率曲线</text>';
    document.getElementById('epochInfo').textContent = '尚未开始';
    return;
  }
  const n = epochs.length;
  const last = epochs[n - 1];
  document.getElementById('epochInfo').textContent = `Epoch ${last.epoch}/40 · Loss ${last.loss.toFixed(3)} · 验证 acc ${(last.val_acc*100).toFixed(1)}%`;
  const maxLoss = Math.max(...epochs.map(e => e.loss), 0.5);
  const x = i => padL + (n === 1 ? 0 : i / 39) * pw;
  const yLoss = v => padT + (1 - Math.min(v / maxLoss, 1)) * ph;
  const yAcc = v => padT + (1 - v) * ph;

  let grid = '';
  for (let k = 0; k <= 4; k++) {
    const yy = padT + (k / 4) * ph;
    grid += `<line x1="${padL}" y1="${yy}" x2="${W-padR}" y2="${yy}" stroke="#e5e8f0" stroke-dasharray="3,3"/>`;
    grid += `<text x="${padL-6}" y="${yy+4}" text-anchor="end" font-size="10" fill="#98a2b3">${(maxLoss*(1-k/4)).toFixed(2)}</text>`;
    grid += `<text x="${W-padR+6}" y="${yy+4}" font-size="10" fill="#12a150">${(1-k/4).toFixed(2)}</text>`;
  }
  for (let ep = 1; ep <= 40; ep += 5) {
    const xx = padL + ((ep - 1) / 39) * pw;
    grid += `<text x="${xx}" y="${H-10}" text-anchor="middle" font-size="10" fill="#667085">${ep}</text>`;
  }
  const path = (fn) => epochs.map((e, i) => `${i===0?'M':'L'}${x(i).toFixed(1)},${fn(e).toFixed(1)}`).join(' ');
  svg.innerHTML = grid +
    `<path d="${path(e => yLoss(e.loss))}" fill="none" stroke="#e5484d" stroke-width="2.5"/>` +
    `<path d="${path(e => yAcc(e.val_acc))}" fill="none" stroke="#12a150" stroke-width="2.5"/>` +
    `<path d="${path(e => yAcc(e.val_macro_f1))}" fill="none" stroke="#2f5af5" stroke-width="2.5" stroke-dasharray="5,3"/>` +
    `<circle cx="${x(n-1)}" cy="${yLoss(last.loss)}" r="4" fill="#e5484d"/>` +
    `<circle cx="${x(n-1)}" cy="${yAcc(last.val_macro_f1)}" r="4" fill="#2f5af5"/>`;
}

const MODEL_NAMES = { random_forest: '随机森林 RandomForest (500棵)', extra_trees: '极端随机树 ExtraTrees (500棵)', logreg: '逻辑回归 LogisticRegression', mlp: '神经网络 MLP (128-64)' };

function renderResult(res) {
  document.getElementById('resultSection').style.display = 'block';
  document.getElementById('kpiRow').innerHTML = `
    <div class="card kpi"><div class="num">${(res.val_accuracy*100).toFixed(1)}%</div><div class="lab">未见演员验证集总准确率</div></div>
    <div class="card kpi"><div class="num">${res.val_macro_f1.toFixed(3)}</div><div class="lab">验证集 Macro-F1（最佳：${MODEL_NAMES[res.best_model] || res.best_model}）</div></div>
    <div class="card kpi"><div class="num">${res.non_overlapping.macro_f1.toFixed(3)}</div><div class="lab">严格不重叠子集 Macro-F1（n=${res.non_overlapping.samples}）</div></div>
    <div class="card kpi"><div class="num">${res.total_seconds}s</div><div class="lab">本次完整训练与验收预计算总耗时</div></div>`;

  let mt = '<tr><th>模型</th><th>验证准确率</th><th>验证 Macro-F1</th><th>不重叠子集表现</th><th>按演员分组CV</th><th>训练耗时</th><th>状态</th></tr>';
  for (const [k, m] of Object.entries(res.models)) {
    const best = k === res.best_model;
    mt += `<tr class="${best?'best':''}"><td>${MODEL_NAMES[k]||k}</td><td>${(m.val_accuracy*100).toFixed(1)}%</td><td>${m.val_macro_f1.toFixed(3)}</td><td>${k===res.best_model ? (res.non_overlapping.macro_f1.toFixed(3)+' (n='+res.non_overlapping.samples+')') : '—'}</td><td>${m.train_actor_group_cv_macro_f1.toFixed(3)}</td><td>${m.fit_seconds}s</td><td>${best?'已选用并保存 ✔':''}</td></tr>`;
  }
  document.getElementById('modelTable').innerHTML = mt;

  // Confusion matrix
  const L = res.labels;
  const maxVal = Math.max(...res.confusion_matrix.flat());
  let cmh = '<table style="table-layout:fixed;"><tr><th style="background:#fff;">真实 \\ 预测</th>' + L.map(l => `<th style="text-align:center;">${LABEL_ZH[l]}</th>`).join('') + '</tr>';
  res.confusion_matrix.forEach((row, i) => {
    cmh += `<tr><td style="font-weight:700;font-size:12px;">${LABEL_ZH[L[i]]}</td>` + row.map((v, j) => {
      const alpha = v === 0 ? 0 : (0.15 + 0.55 * (v / Math.max(maxVal, 1)));
      const bg = i === j ? `rgba(18,161,80,${alpha})` : `rgba(229,72,77,${alpha})`;
      return `<td class="cm-cell" style="background:${bg};">${v}</td>`;
    }).join('') + '</tr>';
  });
  cmh += '</table>';
  document.getElementById('cmBox').innerHTML = cmh;

  // Per class bars
  let pc = '<table><tr><th>类别</th><th>样本数(命中/总数)</th><th>精确率 Precision</th><th>召回率 Recall</th></tr>';
  for (const [lab, d] of Object.entries(res.per_class)) {
    pc += `<tr><td><span class="chip ${'c-'+lab}">${LABEL_ZH[lab]}</span></td><td>${d.correct} / ${d.val_samples}</td>
      <td>${(d.precision*100).toFixed(1)}%</td><td style="font-weight:700;">${(d.recall*100).toFixed(1)}%</td></tr>`;
  }
  pc += '</table>';
  document.getElementById('perClassBox').innerHTML = pc;

  // Build segment selector list: val intervals first, then train intervals
  const allSegs = [];
  const ivSeen = new Set();
  for (const iv of res.val_by_interval) {
    allSegs.push({ vid: iv.clip_id.replace('mixkit_', ''), clip_id: iv.clip_id, t0: iv.t[0], t1: iv.t[1], label: iv.label, zh: iv.zh, meta: `验证集(未见演员) · 命中 ${iv.correct}/${iv.windows}`, tag: 'val' });
  }
  fetch('/api/state'); // noop keepalive
  // Fetch demo list via intervals embedded: use known interval list endpoint alternative -> build from val_by_interval + mistakes + train presets
  const extraPresets = [
    { vid: '2272', t0: 1.0, t1: 12.0, label: 'dribble', zh: '运球', meta: '训练集参考 · 侧面运球' },
    { vid: '44451', t0: 0.2, t1: 4.5, label: 'shoot', zh: '投篮', meta: '训练集参考 · 低角度投篮' },
    { vid: '39566', t0: 1.0, t1: 9.0, label: 'distract', zh: '干扰/持球把玩', meta: '训练集参考 · 近脸转球' },
  ];
  const html = [];
  html.push('<div style="font-size:12px;color:#12a150;font-weight:700;margin:4px 0;">验证集片段（模型训练时完全没见过这些演员）：</div>');
  for (const s of allSegs) {
    html.push(segBtnHtml(s, false));
  }
  html.push('<div style="font-size:12px;color:#667085;font-weight:700;margin:10px 0 4px;">训练集参考片段（模型见过这些演员）：</div>');
  for (const s of extraPresets) {
    html.push(segBtnHtml(s, false));
  }
  document.getElementById('segList').innerHTML = html.join('');

  // Val by interval table
  let ivh = '<tr><th>片段 / 时间</th><th>真实标签</th><th>命中/窗口数</th><th>预测分布</th></tr>';
  for (const iv of res.val_by_interval) {
    const vid = iv.clip_id.replace('mixkit_', '');
    const dist = Object.entries(iv.pred_dist).filter(([_, v]) => v > 0).map(([k, v]) => `${LABEL_ZH[k]}:${v}`).join(', ');
    ivh += `<tr style="cursor:pointer;" onclick="selectSegment('${vid}', ${iv.t[0]}, ${iv.t[1]}, '${iv.label}')"><td>${iv.clip_id}<br><span class="muted">${iv.t[0]}–${iv.t[1]}s</span></td><td><span class="chip c-${iv.label}">${iv.zh}</span></td><td style="font-weight:700;color:${iv.correct===iv.windows?'#12a150':'#e5484d'}">${iv.correct}/${iv.windows}</td><td style="font-size:12px;">${dist}</td></tr>`;
  }
  document.getElementById('ivTable').innerHTML = ivh;

  // Mistakes
  document.getElementById('mistakeCount').textContent = `${res.mistakes.length} 个误判窗口`;
  if (res.mistakes.length === 0) {
    document.getElementById('mistakeBox').innerHTML = '<div style="color:#12a150;padding:20px;">验证集所有窗口全部预测正确，0 误判！</div>';
  } else {
    let mh = '<table><tr><th>视频与时间</th><th>真实标签</th><th>误判为</th><th>置信度</th></tr>';
    for (const m of res.mistakes) {
      mh += `<tr class="mistake-item" onclick="selectSegment('${m.vid}', ${m.t_start}, ${m.t_end}, '${m.true}')"><td>${m.clip_id}<br><span class="muted">${m.t_start}–${m.t_end}s</span></td><td><span class="chip c-${m.true}">${m.true_zh}</span></td><td><span class="chip c-${m.pred}">${m.pred_zh}</span></td><td>${(m.conf*100).toFixed(0)}%</td></tr>`;
    }
    document.getElementById('mistakeBox').innerHTML = mh;
  }

  // Auto-load first val shoot segment for immediate visual proof
  const shootSeg = allSegs.find(s => s.label === 'shoot') || allSegs[0];
  if (shootSeg && currentVid === null) {
    selectSegment(shootSeg.vid, shootSeg.t0, shootSeg.t1, shootSeg.label);
  }
}

function segBtnHtml(s, active) {
  return `<button class="seg-btn ${active?'active':''}" onclick="selectSegment('${s.vid}', ${s.t0}, ${s.t1}, '${s.label}')">
    <span class="chip c-${s.label}" style="margin-right:4px;">${s.zh}</span> ${s.clip_id || ('mixkit_'+s.vid)} [${s.t0}s - ${s.t1}s]
    <span class="m">${s.meta}</span></button>`;
}

const vidEl = document.getElementById('vid');
const canvas = document.getElementById('overlay');
const ctx = canvas.getContext('2d');

async function selectSegment(vid, t0, t1, label) {
  activeRange = [t0, t1, label];
  document.getElementById('loopSeg').checked = true;
  document.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
  const targetOnclick = `selectSegment('${vid}', ${t0}, ${t1}, '${label}')`;
  document.querySelectorAll('.seg-btn').forEach(b => { if (b.getAttribute('onclick') === targetOnclick) b.classList.add('active'); });

  if (currentVid !== vid) {
    currentVid = vid;
    document.getElementById('vidMeta').textContent = '加载骨骼与预测数据…';
    const r = await fetch('/api/demo/' + vid);
    currentDemo = await r.json();
    predMap = new Map();
    for (const p of currentDemo.preds) predMap.set(Math.round(p.t * 1000), p);
    vidEl.src = '/media/' + vid + '.mp4';
  }
  const seekAndPlay = () => {
    try { vidEl.currentTime = t0 + 0.02; } catch (e) {}
    vidEl.play().catch(() => {});
  };
  if (vidEl.readyState >= 1) seekAndPlay();
  else vidEl.addEventListener('loadedmetadata', seekAndPlay, { once: true });

  renderTimelineStatic();
}

function togglePlay() {
  if (vidEl.paused) vidEl.play().catch(() => {}); else vidEl.pause();
}

function renderTimelineStatic() {
  const tl = document.getElementById('timeline');
  tl.querySelectorAll('.tl-seg').forEach(e => e.remove());
  if (!currentDemo || !activeRange) return;
  const dur = currentDemo.duration || vidEl.duration || 10;
  for (const iv of currentDemo.intervals) {
    const seg = document.createElement('div');
    seg.className = 'tl-seg';
    seg.style.left = (iv.t0 / dur * 100) + '%';
    seg.style.width = Math.max(1, (iv.t1 - iv.t0) / dur * 100) + '%';
    seg.style.background = COLORS[iv.label] || '#888';
    seg.textContent = (iv.split === 'val' ? '验证·' : '训练·') + iv.zh;
    seg.style.fontSize = '10px';
    tl.appendChild(seg);
  }
  document.getElementById('vidMeta').textContent =
    `${currentDemo.clip_id}（${currentDemo.title}）· 时长 ${dur.toFixed(1)}s · 许可：${currentDemo.license}。彩色横条为人工核验的动作区间，未标色部分无真值标签，模型仍会照常预测。`;
}

vidEl.addEventListener('timeupdate', updateOverlay);
vidEl.addEventListener('seeked', updateOverlay);
vidEl.addEventListener('loadeddata', () => { renderTimelineStatic(); updateOverlay(); });
setInterval(updateOverlay, 80); // smooth overlay even when paused/scrubbing

const BONES = [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28],[0,11],[0,12],[27,29],[28,30]];

function findPredAt(t) {
  if (!currentDemo) return null;
  // binary search nearest t in preds (sorted)
  const arr = currentDemo.preds;
  let lo = 0, hi = arr.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].t < t) lo = mid + 1; else hi = mid;
  }
  const cand = arr[lo];
  const prev = arr[Math.max(0, lo - 1)];
  const best = (!prev || Math.abs(cand.t - t) < Math.abs(prev.t - t)) ? cand : prev;
  return (Math.abs(best.t - t) < 0.22) ? best : null;
}

function updateOverlay() {
  const w = canvas.clientWidth || 640, h = canvas.clientHeight || 360;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  ctx.clearRect(0, 0, w, h);
  const t = vidEl.currentTime || 0;

  // cursor
  if (currentDemo) {
    const dur = currentDemo.duration || vidEl.duration || 10;
    document.getElementById('tlCursor').style.left = Math.min(100, t / dur * 100) + '%';
  }

  // skeleton overlay
  if (currentDemo && document.getElementById('showSkel').checked) {
    // frames sorted by t; find nearest
    const fr = currentDemo.frames;
    let lo = 0, hi = fr.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (fr[mid].t < t) lo = mid + 1; else hi = mid; }
    const f = fr[lo];
    if (f && f.p && Math.abs(f.t - t) < 0.12) {
      // video uses object-fit: contain, compute rendered box
      const vw = vidEl.videoWidth || 1280, vh = vidEl.videoHeight || 720;
      const scale = Math.min(w / vw, h / vh);
      const ox = (w - vw * scale) / 2, oy = (h - vh * scale) / 2;
      ctx.lineWidth = Math.max(2, 3 * scale);
      ctx.strokeStyle = 'rgba(30, 240, 120, 0.92)';
      ctx.beginPath();
      for (const [a, b] of BONES) {
        ctx.moveTo(ox + f.p[a][0] * vw * scale, oy + f.p[a][1] * vh * scale);
        ctx.lineTo(ox + f.p[b][0] * vw * scale, oy + f.p[b][1] * vh * scale);
      }
      ctx.stroke();
      ctx.fillStyle = '#ffe14d';
      for (const pt of f.p) {
        ctx.beginPath();
        ctx.arc(ox + pt[0] * vw * scale, oy + pt[1] * vh * scale, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // HUD
  const p = findPredAt(t);
  const hudPred = document.getElementById('hudPred');
  if (!p) {
    hudPred.textContent = '姿态窗口不足';
    hudPred.style.color = '#cbd5e1';
  } else {
    hudPred.textContent = '预测：' + (LABEL_ZH[p.pred] || p.pred);
    hudPred.style.color = COLORS[p.pred] || '#fff';
  }
  const gt = p ? p.gt : null;
  let gtText = '真实标签：未标注区间';
  if (gt) {
    const hit = p && p.pred === gt;
    gtText = '真实标签：' + (LABEL_ZH[gt] || gt) + (hit ? '  ✔ 命中' : '  ✘ 误判');
  } else if (p && activeRange && t >= activeRange[0] - 0.05 && t <= activeRange[1] + 0.05) {
    // 窗口跨在区间边界时按当前选中区间提示
    gtText = '当前选中区间参考标签：' + (LABEL_ZH[activeRange[2]] || activeRange[2]);
  }
  document.getElementById('hudGt').textContent = gtText;

  const probsBox = document.getElementById('hudProbs');
  if (p) {
    probsBox.innerHTML = ['idle', 'dribble', 'shoot', 'distract'].map(lab => {
      const val = p.probs[lab] || 0;
      return `<div class="p-row"><span style="width:52px;color:#e2e8f0;">${LABEL_ZH[lab].slice(0,2)}</span><div class="p-bar"><div class="p-fill" style="width:${(val*100).toFixed(1)}%;background:${COLORS[lab]}"></div></div><span style="width:36px;text-align:right;">${(val*100).toFixed(0)}%</span></div>`;
    }).join('');
  } else {
    probsBox.innerHTML = '';
  }

  // Loop selected segment
  if (document.getElementById('loopSeg').checked && activeRange && !vidEl.seeking) {
    if (t >= activeRange[1] - 0.02 || t < activeRange[0] - 0.5) {
      vidEl.currentTime = activeRange[0] + 0.01;
    }
  }
}
</script>
<script>
(function () {
  const LC = { idle: '#4e6b8a', dribble: '#f76b15', shoot: '#e5484d', distract: '#8e4ec6' };
  const LZ = { idle: '静止/站立', dribble: '运球', shoot: '投篮', distract: '干扰/把玩' };
  const STATE_ZH = {
    NO_CAMERA: '未启动摄像头', NO_PERSON: '未检测到人体', TRACKING: '人体追踪中', CALIBRATING: '校准中',
    READY: '就绪', BALL_ATTACHED: '虚拟持球', DRIBBLING: '空气运球中', BALL_IN_FLIGHT: '投篮飞行中',
    SCORED: '命中得分', MISSED: '未命中', TRACKING_LOST: '追踪丢失', PAUSED: '已暂停', ERROR: '错误'
  };
  const PRESETS = {
    demo: [
      { vid: '2272', t0: 0.4, t1: 5.4, label: 'dribble', dominant: 'Auto', note: '连续运球' },
      { vid: '2278', t0: 2.5, t1: 4.7, label: 'shoot', dominant: 'Right', note: '正面投篮' },
      { vid: '44451', t0: 9.9, t1: 12.5, label: 'shoot', dominant: 'Right', note: '低角度投篮' }
    ],
    '2288': [
      { vid: '2288', t0: 7.4, t1: 9.4, label: 'shoot', dominant: 'Auto', note: '验证集跳投1' },
      { vid: '2288', t0: 10.0, t1: 12.4, label: 'shoot', dominant: 'Auto', note: '验证集跳投2' }
    ],
    '746': [{ vid: '746', t0: 18.9, t1: 21.9, label: 'shoot', dominant: 'Auto', note: '正面举球出手' }],
    '2272': [{ vid: '2272', t0: 0.4, t1: 11.0, label: 'dribble', dominant: 'Auto', note: '侧面连续运球' }],
    '13846': [{ vid: '13846', t0: 2.0, t1: 8.0, label: 'idle', dominant: 'Auto', note: '站立持球静止' }]
  };
  const BONES = [
    [0,1],[1,2],[2,3],[3,7],[0,4],[4,5],[5,6],[6,8],[9,10],
    [11,12],[11,23],[12,24],[23,24],[11,13],[13,15],[12,14],[14,16],
    [15,17],[15,19],[15,21],[16,18],[16,20],[16,22],
    [23,25],[25,27],[24,26],[26,28],[27,29],[28,30],[27,31],[28,32]
  ];
  const HAND_BONES = [
    [0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],
    [9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]
  ];

  let mode = 'replay';
  let monWs = null;
  let camWs = null;
  let lastMsg = null;
  let wristTrail = [];
  let pendingPreset = null;

  function wsUrl(path) { return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + path; }

  function connectMonitor() {
    if (mode !== 'replay') return;
    monWs = new WebSocket(wsUrl('/ws/replay_pose'));
    monWs.onopen = () => {
      if (pendingPreset) { monWs.send(JSON.stringify({ cmd: 'set_segments', segments: pendingPreset })); pendingPreset = null; }
    };
    monWs.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.type === 'landmarks') { lastMsg = m; drawLiveSkeleton(m.pose_landmarks, m); }
    };
    monWs.onclose = () => { setTimeout(() => { if (mode === 'replay') connectMonitor(); }, 1500); };
  }
  connectMonitor();

  function connectCamMonitor() {
    if (camWs) { try { camWs.close(); } catch (e) {} }
    camWs = new WebSocket('ws://127.0.0.1:8765/v1/landmarks');
    camWs.onmessage = (ev) => {
      if (mode !== 'webcam') return;
      const m = JSON.parse(ev.data);
      if (m.type === 'landmarks') {
        lastMsg = m;
        const norm = (m.pose_landmarks || []).map(p => ({ x: p.x, y: p.y, z: p.z || 0 }));
        drawRawSkeleton(norm, m);
      }
    };
    camWs.onclose = () => { setTimeout(() => { if (mode === 'webcam') connectCamMonitor(); }, 2000); };
  }

  function drawLiveSkeleton(poseLm, msg) {
    if (mode !== 'replay') return;
    const pts = poseLm.map(p => ({ x: p.x, y: p.y }));
    drawSkeletonCommon(pts, { ml: msg.ml, replay: msg.replay, tracking: msg.tracking, labelText: '视频骨骼实时回放 (30 Hz)' });
  }

  function drawRawSkeleton(pts, msg) {
    const tracking = msg.tracking || {};
    drawSkeletonCommon(pts, { ml: null, replay: null, tracking, labelText: '本机摄像头实时骨骼 (ws 8765)', raw: true });
  }

  function drawSkeletonCommon(pts, info) {
    const c = document.getElementById('liveSkel');
    const w = c.clientWidth || 520, h = c.clientHeight || 345;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // grid background
    ctx.strokeStyle = 'rgba(90,130,200,0.08)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 32) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let y = 0; y < h; y += 32) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

    // Smooth auto-fit camera so entire 33-point skeleton stays inside canvas
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of pts) { if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x; if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y; }
    const bw = Math.max(maxX - minX, 0.2), bh = Math.max(maxY - minY, 0.25);
    const targetScale = Math.min((w * 0.78) / bw, (h * 0.76) / bh);
    const targetCx = (minX + maxX) / 2, targetCy = (minY + maxY) / 2;
    if (!window.__skelCam || window.__skelCam.reset) {
      window.__skelCam = { s: targetScale, cx: targetCx, cy: targetCy, reset: false };
    }
    const cam = window.__skelCam;
    cam.s += (targetScale - cam.s) * 0.12;
    cam.cx += (targetCx - cam.cx) * 0.12;
    cam.cy += (targetCy - cam.cy) * 0.12;
    const px = nx => w / 2 + (nx - cam.cx) * cam.s;
    const py = ny => h / 2 + (ny - cam.cy) * cam.s;

    ctx.strokeStyle = '#2ee88a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (const [a, b] of BONES) { ctx.moveTo(px(pts[a].x), py(pts[a].y)); ctx.lineTo(px(pts[b].x), py(pts[b].y)); }
    ctx.stroke();

    ctx.fillStyle = '#ffe14d';
    for (const p of pts) { ctx.beginPath(); ctx.arc(px(p.x), py(p.y), 3.5, 0, Math.PI * 2); ctx.fill(); }

    // highlight dominant wrist
    const dom = info.replay ? info.replay.dominant : 'Right';
    const wi = dom === 'Left' ? 15 : 16;
    wristTrail.push({ x: px(pts[wi].x), y: py(pts[wi].y) });
    if (wristTrail.length > 45) wristTrail.shift();
    ctx.strokeStyle = dom === 'Left' ? '#4cc9f0' : '#ff8fa3';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    wristTrail.forEach((p, i) => { if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
    ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(px(pts[wi].x), py(pts[wi].y), 7, 0, Math.PI * 2); ctx.stroke();

    document.getElementById('skelSourceLabel').textContent = info.labelText;
    if (info.replay) {
      document.getElementById('skelReplayT').textContent = `mixkit_${info.replay.vid}  t=${info.replay.t}s`;
    } else if (info.tracking) {
      document.getElementById('skelReplayT').textContent = `置信度 ${(Number(info.tracking.pose_confidence || 0)).toFixed(2)}`;
    }

    // ML panel
    const tag = document.getElementById('mlLiveTag');
    const probsBox = document.getElementById('mlLiveProbs');
    const kin = document.getElementById('kinematicsLine');
    if (info.raw) {
      tag.className = 'chip chip-none';
      tag.textContent = info.tracking && info.tracking.person_detected ? '真人实时骨骼' : '未检测到人体';
      probsBox.innerHTML = '<div style="font-size:12px;color:#667085;padding:6px 0;">本机摄像头模式下，动作判定由左侧 Airball 原生规则状态机实时完成（见左侧“状态机 / 投篮 / 运球”面板）。</div>';
      const eL = elbowDeg(pts[11], pts[13], pts[15]), eR = elbowDeg(pts[12], pts[14], pts[16]);
      kin.textContent = `左肘角 ${eL.toFixed(1)}° · 右肘角 ${eR.toFixed(1)}°`;
      return;
    }
    const ml = info.ml;
    if (ml) {
      tag.className = 'chip c-' + ml.pred;
      tag.textContent = LZ[ml.pred] || ml.pred;
      probsBox.innerHTML = ['idle', 'dribble', 'shoot', 'distract'].map(lab => {
        const v = ml.probs[lab] || 0;
        return `<div style="display:flex;align-items:center;gap:6px;font-size:11px;margin:3px 0;">
          <span style="width:52px;color:#475467;">${LZ[lab]}</span>
          <div style="flex:1;height:7px;background:#e5e8f0;border-radius:4px;overflow:hidden;"><div style="height:100%;width:${(v*100).toFixed(1)}%;background:${LC[lab]};"></div></div>
          <span style="width:34px;text-align:right;color:#344054;">${(v*100).toFixed(0)}%</span></div>`;
      }).join('');
    } else {
      tag.className = 'chip chip-none'; tag.textContent = '窗口积累中';
    }
    if (info.replay) {
      kin.textContent = `手腕速度 vy=${info.replay.vy_palm.toFixed(2)}/s · 肘角 ${info.replay.elbow_angle_deg.toFixed(1)}° · 优势手 ${info.replay.dominant}`;
    }
  }

  function elbowDeg(a, b, c) {
    const bax = a.x - b.x, bay = a.y - b.y, bcx = c.x - b.x, bcy = c.y - b.y;
    const cos = (bax * bcx + bay * bcy) / ((Math.hypot(bax, bay) * Math.hypot(bcx, bcy)) + 1e-9);
    return Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
  }

  window.applyPreset = function (key) {
    const segs = PRESETS[key];
    if (!segs) return;
    if (mode !== 'replay') switchSource('replay');
    pendingPreset = segs;
    if (monWs && monWs.readyState === WebSocket.OPEN) {
      monWs.send(JSON.stringify({ cmd: 'set_segments', segments: segs }));
      pendingPreset = null;
    }
    wristTrail = [];
    document.querySelectorAll('.seg-preset').forEach(b => b.classList.toggle('active', b.dataset.p === key));
    // highlight active preset via inline style since btn ghost overrides
    document.querySelectorAll('.seg-preset').forEach(b => { b.style.background = b.dataset.p === key ? '#2f5af5' : ''; b.style.color = b.dataset.p === key ? '#fff' : ''; });
  };

  window.switchSource = function (src) {
    mode = src;
    const bR = document.getElementById('btnSrcReplay'), bC = document.getElementById('btnSrcCam');
    bR.className = src === 'replay' ? 'btn' : 'btn ghost';
    bC.className = src === 'webcam' ? 'btn' : 'btn ghost';
    const frame = document.getElementById('airballFrame');
    const app = frame.contentWindow && frame.contentWindow.__airballApp;
    if (src === 'replay') {
      if (camWs) { try { camWs.close(); } catch (e) {} camWs = null; }
      connectMonitor();
      if (app && app.startPoseReplay) app.startPoseReplay(wsUrl('/ws/replay_pose'));
    } else {
      if (monWs) { try { monWs.close(); } catch (e) {} monWs = null; }
      wristTrail = [];
      // Start camera on vision service via server proxy, then drive Airball via startLiveCameraDemo
      fetch('/api/camera/start', { method: 'POST' }).then(() => {
        connectCamMonitor();
        const f = document.getElementById('airballFrame');
        const a = f.contentWindow && f.contentWindow.__airballApp;
        if (a && a.startLiveCameraDemo) a.startLiveCameraDemo();
        else alert('Airball 3D 页面还在初始化，请 3 秒后再点击一次“本机摄像头实时骨骼”。');
      }).catch(err => alert('启动摄像头失败：' + err));
    }
  };

  window.openAirballPopout = function () {
    window.open('/airball/index.html?replay_ws=' + encodeURIComponent(wsUrl('/ws/replay_pose')), '_blank');
  };

  setInterval(() => {
    const f = document.getElementById('airballFrame');
    try {
      const app = f.contentWindow && f.contentWindow.__airballApp;
      if (!app || !app.engine) return;
      const eng = app.engine;
      document.getElementById('abState').textContent = STATE_ZH[eng.machine.state] || eng.machine.state;
      const st = eng.training.liveStats();
      document.getElementById('abShots').textContent = `${st.shots} / ${st.makes}`;
      document.getElementById('abDribbles').textContent = `${st.dribbles} 次`;
      document.getElementById('abFps').textContent = `${app.renderFps || 0} FPS`;
      const evs = (app.replayActionLog || []).slice(-4).reverse();
      const recentDiag = (app.diag.events || []).slice(-3).reverse().map(e => e.detail || e.type);
      const items = evs.length ? evs.map(e => `${e.time} · ${e.label}`) : recentDiag;
      document.getElementById('abEvents').textContent = items.length ? ('Airball 最近事件：' + items.join('  |  ')) : '等待动作事件（投篮释放 / 空气运球 / 命中）…';
    } catch (e) {}
  }, 300);
})();
</script>
</body>
</html>
"""


def _auto_start() -> None:
    with LOCK:
        if STATE["status"] == "idle":
            t = threading.Thread(target=run_training, daemon=True)
            t.start()


if __name__ == "__main__":
    # Auto-start training ~3s after launch so user opening the window sees it in progress
    threading.Timer(3.0, _auto_start).start()
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")
