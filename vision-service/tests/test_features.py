"""特征提取器测试（速度、锚点、回退、置信度）。"""
from __future__ import annotations

from app.features.extractor import FeatureExtractor
from tests.helpers import make_hand, make_pose


def test_extract_hand_features_and_velocity_sign():
    ext = FeatureExtractor()
    pose = make_pose(right_wrist=(0.68, 0.62))
    # 手向下移动（y 增大）
    hand1 = make_hand(cx=0.68, cy=0.50, handedness="Right", confidence=0.92)
    f1 = ext.extract(pose, [hand1], 0.0)
    assert f1["dominant_source"] == "hand"
    assert f1["hand_confidence"] == 0.92
    assert f1["anchor_2d"]["source"] == "palm_center"
    assert f1["wrist_velocity_2d"] == [0.0, 0.0]

    hand2 = make_hand(cx=0.68, cy=0.60, handedness="Right", confidence=0.92)
    f2 = ext.extract(pose, [hand2], 0.1)
    # 掌心向下移动 0.1 → vy 为正（图像 y 向下）
    assert f2["palm_velocity_2d"][1] > 0.3
    assert f2["wrist_velocity_2d"][1] > 0.3
    assert abs(f2["wrist_velocity_2d"][0]) < 1e-6
    assert f2["elbow_angle_deg"] > 0
    assert f2["hand_open_score"] > 0.4
    assert "Right" in f2["hands"] and "Left" in f2["hands"]


def test_extractor_dominant_hand_selection():
    ext = FeatureExtractor()
    pose = make_pose(left_wrist=(0.32, 0.62), right_wrist=(0.68, 0.62))
    left = make_hand(cx=0.32, cy=0.5, handedness="Left", confidence=0.9)
    right = make_hand(cx=0.68, cy=0.5, handedness="Right", confidence=0.8)
    f = ext.extract(pose, [left, right], 0.0, dominant_hand="Left")
    assert f["dominant_hand"] == "Left"
    assert f["hand_confidence"] == 0.9
    assert abs(f["anchor_2d"]["x"] - 0.32) < 0.05


def test_pose_wrist_fallback_has_lower_confidence_and_no_open_score():
    ext = FeatureExtractor({"tracking": {"pose_fallback_confidence_scale": 0.6}})
    pose = make_pose(right_wrist=(0.70, 0.60), visibility=0.9)
    f = ext.extract(pose, [], 0.0)
    assert f["dominant_source"] == "pose_wrist_fallback"
    assert f["hand_confidence"] < 0.6
    assert f["anchor_2d"]["source"] == "pose_wrist_fallback"
    assert f["hand_open_score"] == 0.0
    assert abs(f["anchor_2d"]["x"] - 0.70) < 1e-6


def test_low_visibility_pose_wrist_is_not_used():
    ext = FeatureExtractor()
    pose = make_pose(right_wrist=(0.70, 0.60), visibility=0.2)
    f = ext.extract(pose, [], 0.0)
    assert f["dominant_source"] == "none"
    assert f["anchor_2d"] is None
    assert f["wrist_velocity_2d"] == [0.0, 0.0]


def test_no_pose_no_hand_gives_zero_features():
    ext = FeatureExtractor()
    f = ext.extract([], [], 0.0, pose_detected=False)
    assert f["dominant_source"] == "none"
    assert f["pose_confidence"] == 0.0
    assert f["hands"] == {}


def test_large_time_gap_resets_velocity():
    ext = FeatureExtractor()
    pose = make_pose()
    hand = make_hand(cx=0.68, cy=0.5)
    ext.extract(pose, [hand], 0.0)
    hand_far = make_hand(cx=0.68, cy=0.9)
    f = ext.extract(pose, [hand_far], 2.0)  # dt > 0.5 → 重置，不产生巨大速度
    assert abs(f["palm_velocity_2d"][1]) < 1e-6


def test_velocity_ema_smooths_spikes():
    ext = FeatureExtractor({"features": {"velocity_ema": 0.8}})
    pose = make_pose()
    y = 0.5
    f = None
    for i in range(6):
        f = ext.extract(pose, [make_hand(cx=0.68, cy=y)], i * 0.033)
        y += 0.02
    assert f is not None
    # EMA 后速度低于瞬时速度 (0.02/0.033 ≈ 0.6/s)
    assert 0.1 < f["palm_velocity_2d"][1] < 0.6


def test_all_values_are_finite():
    ext = FeatureExtractor()
    pose = make_pose()
    pose[16]["x"] = float("nan")
    hand = make_hand()
    f = ext.extract(pose, [hand], 0.0)
    import math

    def walk(obj):
        if isinstance(obj, dict):
            for v in obj.values():
                walk(v)
        elif isinstance(obj, list):
            for v in obj:
                walk(v)
        elif isinstance(obj, float):
            assert math.isfinite(obj)

    walk(f)


def _world_pose():
    pts = [{"id": i, "name": f"p{i}", "x": 0.0, "y": 0.0, "z": 0.0, "visibility": 0.95} for i in range(33)]
    # 左臂（索引 11/13/15）竖直向下伸直；右臂（12/14/16）屈肘约 90° 并抬到肩高
    pts[11].update(x=0.2, y=-0.35)
    pts[13].update(x=0.2, y=-0.10)
    pts[15].update(x=0.2, y=0.15)
    pts[12].update(x=-0.2, y=-0.35)
    pts[14].update(x=-0.2, y=-0.10)
    pts[16].update(x=-0.45, y=-0.10, z=0.12)
    pts[23].update(x=0.1, y=0.0)
    pts[24].update(x=-0.1, y=0.0)
    return pts


def test_extractor_3d_features_for_raised_and_straight_arms():
    ext = FeatureExtractor()
    pose = make_pose()
    hand = make_hand(handedness="Left")
    f = ext.extract(pose, [hand], 0.0, pose_world=_world_pose(), dominant_hand="Left")
    assert f["world_available"] is True
    left = f["hands"]["Left"]
    assert abs(left["elbow_angle_3d_deg"] - 180.0) < 0.5
    assert abs(left["arm_extension"] - 1.0) < 0.01
    assert abs(left["wrist_height_m"] - (-0.15)) < 1e-6  # y 向下：手腕低于髋平面 0.15m
    right = f["hands"]["Right"]
    assert 80.0 < right["elbow_angle_3d_deg"] < 100.0
    assert right["arm_extension"] < 0.85
    assert abs(right["wrist_height_m"] - 0.10) < 1e-6  # 手腕高于髋平面 0.10m
    assert f["elbow_angle_3d_deg"] == left["elbow_angle_3d_deg"]
    assert f["wrist_world"] == left["wrist_world"]
    assert f["arm_extension"] == left["arm_extension"]


def test_extractor_without_world_marks_unavailable():
    ext = FeatureExtractor()
    f = ext.extract(make_pose(), [make_hand(handedness="Right")], 0.0)
    assert f["world_available"] is False
    assert f["wrist_world"] is None
    assert f["elbow_angle_3d_deg"] == 0.0
