"""配置加载与校验。

配置目录优先级：
1. 环境变量 AAB_CONFIG_DIR
2. 仓库根目录下 config/
"""
from __future__ import annotations

import copy
import os
import threading
from pathlib import Path
from typing import Any

import yaml

from app.diagnostics.errors import ErrorCode, error_payload

REPO_ROOT = Path(__file__).resolve().parents[3]
VISION_SERVICE_ROOT = Path(__file__).resolve().parents[2]


def config_dir() -> Path:
    env = os.environ.get("AAB_CONFIG_DIR")
    return Path(env) if env else REPO_ROOT / "config"


def log_dir() -> Path:
    env = os.environ.get("AAB_LOG_DIR")
    if env:
        return Path(env)
    return REPO_ROOT / "logs"


DEFAULTS: dict[str, dict[str, Any]] = {
    "vision": {
        "server": {"host": "127.0.0.1", "port": 8765},
        "camera": {
            "device_id": 0,
            "width": 1280,
            "height": 720,
            "target_fps": 30,
            "fallback_width": 640,
            "fallback_height": 480,
            "mirror_preview": True,
            "backend": "dshow",
            "read_fail_limit": 15,
        },
        "models": {
            "pose_model_path": "models/pose_landmarker_lite.task",
            "pose_full_model_path": "models/pose_landmarker_full.task",
            "hand_model_path": "models/hand_landmarker.task",
            "pose_variant": "lite",
            "enable_hand": True,
            "hand_inference_interval": 1,
            "num_hands": 2,
            "min_pose_detection_confidence": 0.5,
            "min_pose_presence_confidence": 0.5,
            "min_hand_detection_confidence": 0.5,
            "min_hand_presence_confidence": 0.5,
            "min_tracking_confidence": 0.5,
        },
        "stream": {
            "landmark_fps": 30,
            "preview_fps": 10,
            "preview_jpeg_quality": 70,
            "preview_max_width": 640,
        },
        "pipeline": {"parallel_inference": True, "smoother_reset_ms": 500},
        "diagnostics": {"log_dir": "logs", "log_level": "INFO", "metrics_window_sec": 60},
    },
    "motion": {
        "tracking": {
            "min_pose_confidence": 0.55,
            "min_hand_confidence": 0.55,
            "min_action_confidence": 0.55,
            "lost_timeout_ms": 900,
            "allow_pose_fallback_actions": False,
            "pose_fallback_confidence_scale": 0.6,
        },
        "smoothing": {"method": "one_euro", "min_cutoff": 2.0, "beta": 2.0, "d_cutoff": 1.0},
        "features": {"velocity_ema": 0.55},
        "calibration": {
            "stable_duration_ms": 1500,
            "timeout_ms": 10000,
            "min_visibility": 0.65,
            "max_shoulder_std": 0.035,
            "max_center_std": 0.03,
            "raise_hand_hold_ms": 600,
        },
        "actions": {
            "dribble": {
                "min_downward_displacement": 0.10,
                "min_downward_speed": 0.65,
                "cooldown_ms": 450,
                "window_ms": 400,
                "rearm_upward_displacement": 0.03,
            },
            "shot": {
                "min_elbow_extension_delta_deg": 18,
                "min_upward_wrist_speed": 0.80,
                "min_upward_displacement": 0.08,
                "cooldown_ms": 700,
                "window_ms": 450,
            },
        },
    },
    "mapping": {
        "interaction_plane": {
            "range_x": 2.0,
            "range_y": 1.0,
            "offset_y": 1.15,
            "control_plane_z": 0.0,
            "use_relative_depth": False,
            "relative_depth_scale": 0.1,
            "max_depth_offset": 0.15,
        },
        "calibration": {
            "half_width_shoulder_factor": 1.9,
            "half_width_min": 0.25,
            "half_width_max": 0.45,
            "half_height_ratio": 0.75,
            "center_y_offset": 0.10,
        },
    },
    "basketball": {
        "ball": {
            "radius": 0.12,
            "mass": 0.62,
            "gravity_scale": 1.0,
            "max_speed": 12.0,
            "follow_smoothing": 0.08,
            "reacquire_radius": 0.35,
            "restitution": 0.62,
            "friction": 0.4,
            "linear_damping": 0.01,
            "angular_damping": 0.12,
            "reacquire_min_air_time_ms": 180,
            "reacquire_max_vertical_speed": 0.6,
            "reset_timeout_ms": 4000,
            "floor_y": 0.0,
        },
        "hoop": {
            "score_trigger_enabled": True,
            "require_downward_crossing": True,
            "rim_center": [0.0, 2.75, 2.9],
            "rim_radius": 0.27,
            "rim_tube_radius": 0.022,
            "rim_segments": 16,
            "backboard_z": 3.28,
            "backboard_width": 1.8,
            "backboard_height": 1.05,
            "backboard_bottom_y": 2.6,
            "score_radius": 0.23,
            "score_confirm_depth": 0.12,
            "score_confirm_timeout_ms": 450,
        },
        "dribble": {"initial_down_speed": 2.6, "inherit_hand_velocity": 0.25, "hand_speed_gain": 0.5},
        "shot": {
            "forward_speed": 4.3,
            "lateral_gain": 0.45,
            "vertical_gain": 1.1,
            "base_upward_speed": 3.2,
            "min_vertical_speed": 1.8,
            "max_vertical_speed": 7.5,
            "max_lateral_speed": 2.2,
            "min_launch_speed": 2.0,
            "max_launch_speed": 11.0,
            "miss_timeout_ms": 4500,
            "reset_delay_ms": 1100,
        },
        "stage": {
            "gravity": -9.81,
            "fixed_timestep": 0.008333,
            "max_substeps": 8,
            "bounds": {"min_x": -3.2, "max_x": 3.2, "min_z": -1.2, "max_z": 5.2},
        },
    },
}

_LOCK = threading.Lock()
_CACHE: dict[str, Any] | None = None
_WARNINGS: list[dict[str, Any]] = []


def deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    """递归合并：override 覆盖 base，返回新 dict。"""
    result = copy.deepcopy(base)
    for key, value in (override or {}).items():
        if isinstance(value, dict) and isinstance(result.get(key), dict):
            result[key] = deep_merge(result[key], value)
        else:
            result[key] = copy.deepcopy(value)
    return result


def _read_yaml(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    try:
        with path.open("r", encoding="utf-8") as fh:
            data = yaml.safe_load(fh)
        return data if isinstance(data, dict) else {}
    except Exception as exc:  # noqa: BLE001
        _WARNINGS.append(error_payload(ErrorCode.INVALID_CONFIG, f"{path.name}: {exc}"))
        return {}


def _sanitize_vision(vision: dict[str, Any]) -> dict[str, Any]:
    """强制网络边界：HTTP/WS 仅允许绑定 127.0.0.1。"""
    server = vision.setdefault("server", {})
    host = str(server.get("host", "127.0.0.1")).strip()
    if host not in ("127.0.0.1", "localhost", "::1"):
        _WARNINGS.append(
            error_payload(
                ErrorCode.INVALID_CONFIG,
                f"server.host={host!r} 不被允许，已强制为 127.0.0.1（服务只允许本机回环访问）。",
            )
        )
        host = "127.0.0.1"
    server["host"] = "127.0.0.1" if host == "localhost" else host
    try:
        port = int(server.get("port", 8765))
        if not (1024 <= port <= 65535):
            raise ValueError("port out of range")
        server["port"] = port
    except Exception:  # noqa: BLE001
        _WARNINGS.append(error_payload(ErrorCode.INVALID_CONFIG, "server.port 无效，已回退 8765。"))
        server["port"] = 8765
    cam = vision.setdefault("camera", {})
    for key in ("device_id", "width", "height", "target_fps", "fallback_width", "fallback_height", "read_fail_limit"):
        try:
            cam[key] = int(cam[key])
        except Exception:  # noqa: BLE001
            cam[key] = DEFAULTS["vision"]["camera"][key]
    cam["mirror_preview"] = bool(cam.get("mirror_preview", True))
    if cam.get("backend") not in ("dshow", "any"):
        cam["backend"] = "dshow"
    stream = vision.setdefault("stream", {})
    for key in ("landmark_fps", "preview_fps", "preview_jpeg_quality", "preview_max_width"):
        try:
            stream[key] = int(stream[key])
        except Exception:  # noqa: BLE001
            stream[key] = DEFAULTS["vision"]["stream"][key]
    stream["preview_fps"] = max(1, min(30, stream["preview_fps"]))
    stream["preview_jpeg_quality"] = max(30, min(95, stream["preview_jpeg_quality"]))
    models = vision.setdefault("models", {})
    if models.get("pose_variant") not in ("lite", "full"):
        models["pose_variant"] = "lite"
    try:
        models["hand_inference_interval"] = max(1, int(models.get("hand_inference_interval", 1)))
    except Exception:  # noqa: BLE001
        models["hand_inference_interval"] = 1
    return vision


def load_configs(force: bool = False) -> dict[str, Any]:
    """加载并合并全部配置（带缓存）。"""
    global _CACHE
    with _LOCK:
        if _CACHE is not None and not force:
            return copy.deepcopy(_CACHE)
        _WARNINGS.clear()
        cdir = config_dir()
        merged: dict[str, Any] = {}
        for name, defaults in DEFAULTS.items():
            file_data = _read_yaml(cdir / f"{name}.yaml")
            merged[name] = deep_merge(defaults, file_data)
        merged["vision"] = _sanitize_vision(merged["vision"])
        merged["_warnings"] = list(_WARNINGS)
        _CACHE = merged
        return copy.deepcopy(merged)


def get_config_section(name: str) -> dict[str, Any]:
    return load_configs()[name]


def get_warnings() -> list[dict[str, Any]]:
    load_configs()
    return list(_WARNINGS)


def resolve_model_path(path_value: str) -> Path:
    """模型相对路径相对于 vision-service/ 目录解析。"""
    p = Path(path_value)
    if p.is_absolute():
        return p
    return VISION_SERVICE_ROOT / p


def public_config(configs: dict[str, Any] | None = None) -> dict[str, Any]:
    """返回给客户端的非敏感配置（剔除内部字段）。"""
    cfgs = configs or load_configs()
    return {k: v for k, v in cfgs.items() if not k.startswith("_")}
