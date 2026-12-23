"""配置加载与校验测试。"""
from __future__ import annotations

import copy

import app.config.settings as settings


def test_defaults_have_required_sections():
    cfgs = settings.load_configs(force=True)
    for section in ("vision", "motion", "mapping", "basketball"):
        assert section in cfgs
    assert cfgs["vision"]["server"]["host"] == "127.0.0.1"
    assert cfgs["vision"]["server"]["port"] == 8765
    assert cfgs["motion"]["actions"]["dribble"]["cooldown_ms"] == 450
    assert cfgs["basketball"]["ball"]["radius"] == 0.12


def test_deep_merge_does_not_mutate_inputs():
    base = {"a": {"b": 1, "c": 2}, "d": 3}
    override = {"a": {"b": 9}}
    merged = settings.deep_merge(base, override)
    assert merged == {"a": {"b": 9, "c": 2}, "d": 3}
    assert base == {"a": {"b": 1, "c": 2}, "d": 3}


def test_non_loopback_host_is_forced_to_localhost(tmp_path, monkeypatch):
    (tmp_path / "vision.yaml").write_text("server:\n  host: 0.0.0.0\n  port: 9999\n", encoding="utf-8")
    monkeypatch.setattr(settings, "config_dir", lambda: tmp_path)
    settings.load_configs(force=True)
    cfgs = settings.load_configs()
    assert cfgs["vision"]["server"]["host"] == "127.0.0.1"
    assert cfgs["vision"]["server"]["port"] == 9999
    assert any(w["error_code"] == "INVALID_CONFIG" for w in cfgs["_warnings"])
    settings.load_configs(force=True)  # 恢复真实配置缓存


def test_invalid_values_fall_back_to_defaults(tmp_path, monkeypatch):
    (tmp_path / "vision.yaml").write_text(
        "server:\n  port: not-a-port\nstream:\n  preview_fps: 999\n  preview_jpeg_quality: 5\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(settings, "config_dir", lambda: tmp_path)
    cfgs = settings.load_configs(force=True)
    assert cfgs["vision"]["server"]["port"] == 8765
    assert cfgs["vision"]["stream"]["preview_fps"] == 30
    assert cfgs["vision"]["stream"]["preview_jpeg_quality"] == 30
    settings.load_configs(force=True)


def test_invalid_yaml_falls_back_to_defaults(tmp_path, monkeypatch):
    (tmp_path / "motion.yaml").write_text("tracking: [unclosed\n", encoding="utf-8")
    monkeypatch.setattr(settings, "config_dir", lambda: tmp_path)
    cfgs = settings.load_configs(force=True)
    assert cfgs["motion"]["tracking"]["min_pose_confidence"] == 0.55
    assert any(w["error_code"] == "INVALID_CONFIG" for w in cfgs["_warnings"])
    settings.load_configs(force=True)


def test_public_config_strips_internal_fields():
    cfgs = settings.load_configs(force=True)
    public = settings.public_config(cfgs)
    assert "_warnings" not in public
    assert copy.deepcopy(public) == public
