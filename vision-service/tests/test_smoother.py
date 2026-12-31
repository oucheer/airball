"""One Euro 平滑器测试。"""
from __future__ import annotations

import statistics

from app.landmarks.smoother import LandmarkSmoother, OneEuroFilter


def _points(values):
    return [
        {"id": i, "name": f"p{i}", "x": v[0], "y": v[1], "z": 0.0, "visibility": 0.9}
        for i, v in enumerate(values)
    ]


def test_one_euro_constant_signal_is_stable():
    f = OneEuroFilter(min_cutoff=1.0, beta=0.03)
    out = [f.filter(0.5, t * 0.033) for t in range(30)]
    assert all(abs(v - 0.5) < 1e-9 for v in out)


def test_one_euro_reduces_jitter():
    f = OneEuroFilter()
    raw = [0.5 + (0.03 if i % 2 == 0 else -0.03) for i in range(60)]
    out = [f.filter(v, i / 30.0) for i, v in enumerate(raw)]
    raw_tail = raw[20:]
    out_tail = out[20:]
    assert statistics.pstdev(out_tail) < statistics.pstdev(raw_tail) * 0.6


def test_one_euro_follows_fast_motion():
    f = OneEuroFilter()
    out = 0.0
    for i in range(40):
        x = 0.2 + 0.02 * i  # 0.6/s 匀速移动
        out = f.filter(x, i / 30.0)
    assert abs(out - 1.0) < 0.06


def test_one_euro_reset_and_time_gap():
    f = OneEuroFilter()
    assert f.filter(0.2, 0.0) == 0.2
    for i in range(1, 10):
        f.filter(0.9, i / 30.0)
    # 超过 0.5s 间隔后视为新轨迹，直接回到输入值
    assert abs(f.filter(0.1, 2.0) - 0.1) < 1e-6


def test_smoother_smooth_pose_preserves_visibility_and_count():
    s = LandmarkSmoother()
    pts = _points([(0.1, 0.2), (0.3, 0.4)])
    out = s.smooth_pose(pts, 0.0)
    assert len(out) == 2
    assert out[0]["visibility"] == 0.9
    assert out[0]["x"] == 0.1


def test_smoother_hand_resets_after_gap():
    s = LandmarkSmoother()
    hand = {"handedness": "Right", "confidence": 0.9, "landmarks": [{"id": 0, "name": "wrist", "x": 0.2, "y": 0.3, "z": 0.0}], "palm_center": {"x": 0.2, "y": 0.3, "z": 0.0}}
    for i in range(10):
        s.smooth_hand(hand, i / 30.0)
    hand2 = {"handedness": "Right", "confidence": 0.9, "landmarks": [{"id": 0, "name": "wrist", "x": 0.8, "y": 0.3, "z": 0.0}], "palm_center": {"x": 0.8, "y": 0.3, "z": 0.0}}
    out = s.smooth_hand(hand2, 1.0)  # 间隔 > 0.4s 重置
    assert abs(out["landmarks"][0]["x"] - 0.8) < 1e-6


def test_smoother_reset_all():
    s = LandmarkSmoother()
    pts = _points([(0.5, 0.5)])
    for i in range(10):
        s.smooth_pose(pts, i / 30.0)
    s.reset_all()
    out = s.smooth_pose(_points([(0.1, 0.1)]), 0.5)
    assert out[0]["x"] == 0.1


def test_smoother_smooth_pose_world_reduces_jitter_and_resets():
    s = LandmarkSmoother()
    pts = [{"id": 15, "name": "left_wrist", "x": 0.0 + (0.02 if i % 2 else -0.02), "y": -0.3, "z": 0.1, "visibility": 0.9} for i in range(1)]
    out = []
    for i in range(40):
        p = dict(pts[0], x=0.02 if i % 2 else -0.02)
        out.append(s.smooth_pose_world([p], i / 30.0)[0]["x"])
    tail = out[20:]
    assert statistics.pstdev(tail) < 0.02 * 0.6
    s.reset_pose()
    fresh = s.smooth_pose_world([dict(pts[0], x=0.5)], 5.0)[0]
    assert fresh["x"] == 0.5
