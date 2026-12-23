"""运动学纯函数测试。"""
from __future__ import annotations

from app.features.kinematics import (
    arm_elbow_angle,
    distance2d,
    elbow_angle,
    hand_open_score,
    resolve_arm_side,
    speed_2d,
)
from tests.helpers import make_hand, make_pose


def test_elbow_angle_straight_arm_is_180():
    s = {"x": 0.5, "y": 0.2}
    e = {"x": 0.5, "y": 0.4}
    w = {"x": 0.5, "y": 0.6}
    assert abs(elbow_angle(s, e, w) - 180.0) < 0.01


def test_elbow_angle_bent_arm_is_90():
    s = {"x": 0.5, "y": 0.2}
    e = {"x": 0.5, "y": 0.4}
    w = {"x": 0.7, "y": 0.4}
    assert abs(elbow_angle(s, e, w) - 90.0) < 0.01


def test_elbow_angle_invalid_points_returns_zero():
    assert elbow_angle({"x": 0.5, "y": 0.5}, {"x": 0.5, "y": 0.5}, {"x": 0.6, "y": 0.6}) == 0.0
    assert elbow_angle({}, {}, {}) == 0.0


def test_speed_2d_units_and_direction():
    prev = {"x": 0.2, "y": 0.5}
    curr = {"x": 0.3, "y": 0.4}
    vx, vy = speed_2d(prev, curr, 0.1)
    assert abs(vx - 1.0) < 1e-6
    assert abs(vy - (-1.0)) < 1e-6  # y 向上为负


def test_speed_2d_handles_bad_dt_and_nan():
    assert speed_2d(None, {"x": 0.2, "y": 0.2}, 0.1) == (0.0, 0.0)
    vx, vy = speed_2d({"x": 0.0, "y": 0.0}, {"x": float("nan"), "y": 0.5}, 0.1)
    assert (vx, vy) == (0.0, 0.0)
    vx, vy = speed_2d({"x": 0.0, "y": 0.0}, {"x": 0.01, "y": 0.0}, 0.0)
    assert vx > 0  # dt 被钳制到最小正值，不产生除零


def test_hand_open_score_open_gt_closed():
    open_hand = make_hand(open_hand=True)
    closed_hand = make_hand(open_hand=False)
    open_score = hand_open_score(open_hand["landmarks"])
    closed_score = hand_open_score(closed_hand["landmarks"])
    assert 0.4 < open_score <= 1.0
    assert 0.0 <= closed_score < open_score


def test_hand_open_score_incomplete_landmarks():
    assert hand_open_score([]) == 0.0
    assert hand_open_score([{"x": 0.1, "y": 0.1}] * 5) == 0.0


def test_distance2d():
    assert abs(distance2d({"x": 0.0, "y": 0.0}, {"x": 0.3, "y": 0.4}) - 0.5) < 1e-9


def test_resolve_arm_side_and_pose_elbow():
    pose = make_pose(left_wrist=(0.30, 0.62), right_wrist=(0.72, 0.62))
    assert resolve_arm_side(pose, {"x": 0.29, "y": 0.60}) == "left"
    assert resolve_arm_side(pose, {"x": 0.74, "y": 0.60}) == "right"
    assert resolve_arm_side(pose, None) == "right"
    angle = arm_elbow_angle(pose, "right")
    assert 0.0 < angle <= 180.0
