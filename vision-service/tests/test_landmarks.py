"""Landmark schema、镜像与左右手语义测试。"""
from __future__ import annotations

from types import SimpleNamespace

from app.landmarks.mirror import apply_output_mirror, mirror_velocity, swap_handedness_label
from app.landmarks.schema import (
    HAND_LANDMARK_NAMES,
    POSE_LANDMARK_NAMES,
    hands_from_raw,
    palm_center_from_points,
    pose_landmarks_from_raw,
)


def _raw_pose(n: int = 33):
    return [SimpleNamespace(x=i / 100.0, y=i / 200.0, z=0.01, visibility=0.9, presence=0.8) for i in range(n)]


def _raw_hand(n: int = 21, offset: float = 0.0):
    return [SimpleNamespace(x=0.5 + offset + i / 1000.0, y=0.6, z=0.0) for i in range(n)]


def test_landmark_name_tables():
    assert len(POSE_LANDMARK_NAMES) == 33
    assert len(HAND_LANDMARK_NAMES) == 21
    assert POSE_LANDMARK_NAMES[11] == "left_shoulder"
    assert POSE_LANDMARK_NAMES[16] == "right_wrist"
    assert HAND_LANDMARK_NAMES[0] == "wrist"
    assert HAND_LANDMARK_NAMES[9] == "middle_finger_mcp"


def test_pose_landmarks_keep_full_index_set_even_when_missing():
    pts = pose_landmarks_from_raw(_raw_pose(10))
    assert len(pts) == 33
    assert pts[0]["x"] == 0.0
    assert pts[10]["visibility"] == 0.0
    assert pts[32]["visibility"] == 0.0
    assert [p["id"] for p in pts] == list(range(33))


def test_pose_mirror_flips_x_only():
    pts = pose_landmarks_from_raw(_raw_pose(33), mirror=True)
    assert abs(pts[10]["x"] - (1.0 - 0.10)) < 1e-6
    assert pts[10]["y"] == 0.05
    assert pts[10]["visibility"] == 0.8  # min(visibility, presence)


def test_handedness_swapped_for_raw_camera_input():
    hands = hands_from_raw([_raw_hand()], [[SimpleNamespace(category_name="Left", score=0.9)]], swap_handedness=True)
    assert len(hands) == 1
    assert hands[0]["handedness"] == "Right"
    assert hands[0]["confidence"] == 0.9
    assert len(hands[0]["landmarks"]) == 21


def test_hand_mirror_flips_landmarks_and_palm_center():
    raw = _raw_hand(21, offset=0.1)
    hands = hands_from_raw([raw], [[SimpleNamespace(category_name="Left", score=0.8)]], mirror=True, swap_handedness=True)
    hand = hands[0]
    assert hand["handedness"] == "Right"  # 标签不随镜像改变
    expected_wrist_x = 1.0 - 0.6
    assert abs(hand["landmarks"][0]["x"] - expected_wrist_x) < 1e-5
    # 掌心中心应等于镜像后的点平均
    palm_expected = 1.0 - (0.6 + 0.605 + 0.609 + 0.613 + 0.617) / 5.0
    assert abs(hand["palm_center"]["x"] - palm_expected) < 1e-4


def test_duplicate_handedness_keeps_highest_confidence():
    hands = hands_from_raw(
        [_raw_hand(21, 0.0), _raw_hand(21, 0.2)],
        [
            [SimpleNamespace(category_name="Right", score=0.6)],
            [SimpleNamespace(category_name="Right", score=0.9)],
        ],
        swap_handedness=True,
    )
    assert len(hands) == 1
    assert hands[0]["handedness"] == "Left"  # 原始 Right 标签交换为用户左手
    assert hands[0]["confidence"] == 0.9


def test_apply_output_mirror_flips_coordinates_and_velocity_but_not_labels():
    pose = pose_landmarks_from_raw(_raw_pose(33))
    hand = hands_from_raw([_raw_hand()], [[SimpleNamespace(category_name="Left", score=0.9)]])[0]
    features = {
        "wrist_velocity_2d": [0.4, -0.2],
        "palm_velocity_2d": [0.3, 0.1],
        "anchor_2d": {"x": 0.7, "y": 0.5, "z": 0.0},
        "hands": {"Right": {"wrist_velocity_2d": [0.4, -0.2], "anchor": {"x": 0.7, "y": 0.5}}},
    }
    pose_m, hands_m, feats_m = apply_output_mirror(pose, [hand], features, mirror=True)
    assert abs(pose_m[16]["x"] - (1.0 - pose[16]["x"])) < 1e-6
    assert hands_m[0]["handedness"] == "Right"
    assert abs(hands_m[0]["landmarks"][0]["x"] - (1.0 - hand["landmarks"][0]["x"])) < 1e-5
    assert feats_m["wrist_velocity_2d"] == [-0.4, -0.2]
    assert abs(feats_m["anchor_2d"]["x"] - 0.3) < 1e-6
    assert feats_m["hands"]["Right"]["wrist_velocity_2d"] == [-0.4, -0.2]
    # 原对象不被修改
    assert features["wrist_velocity_2d"] == [0.4, -0.2]


def test_apply_output_mirror_noop_when_disabled():
    pose = pose_landmarks_from_raw(_raw_pose(33))
    pose2, _, _ = apply_output_mirror(pose, [], {"wrist_velocity_2d": [0.1, 0.2]}, mirror=False)
    assert pose2 is pose


def test_swap_handedness_and_velocity_helpers():
    assert swap_handedness_label("Left") == "Right"
    assert swap_handedness_label("Right") == "Left"
    assert swap_handedness_label("Unknown") == "Unknown"
    assert mirror_velocity(0.5, 0.25) == (-0.5, 0.25)


def test_palm_center_average_of_wrist_and_mcps():
    pts = [{"x": 0.0, "y": 0.0, "z": 0.0} for _ in range(21)]
    pts[0].update(x=0.5, y=0.6)
    pts[5].update(x=0.4, y=0.5)
    pts[9].update(x=0.5, y=0.5)
    pts[13].update(x=0.6, y=0.5)
    pts[17].update(x=0.7, y=0.6)
    palm = palm_center_from_points(pts)
    assert abs(palm["x"] - 0.54) < 1e-6
    assert abs(palm["y"] - 0.54) < 1e-6


def test_pose_world_from_raw_keeps_meters_and_mirrors_about_origin():
    from app.landmarks.schema import pose_world_from_raw

    raw = [SimpleNamespace(x=0.05 * i, y=-0.02 * i, z=0.01 * i, visibility=0.9, presence=0.8) for i in range(33)]
    pts = pose_world_from_raw(raw)
    assert len(pts) == 33
    assert pts[11]["x"] == 0.55
    assert pts[11]["y"] == -0.22
    assert pts[11]["z"] == 0.11
    assert pts[11]["visibility"] == 0.8
    mirrored = pose_world_from_raw(raw, mirror=True)
    assert mirrored[11]["x"] == -0.55
    assert mirrored[11]["y"] == pts[11]["y"]


def test_pose_world_from_raw_pads_missing_points():
    from app.landmarks.schema import pose_world_from_raw

    pts = pose_world_from_raw([SimpleNamespace(x=0.1, y=0.2, z=0.3, visibility=0.7) for _ in range(5)])
    assert len(pts) == 33
    assert pts[4]["visibility"] == 0.7
    assert pts[5]["x"] == 0.0 and pts[32]["visibility"] == 0.0


def test_hands_include_world_landmarks_and_mirror_flips_world_x():
    from app.landmarks.mirror import mirror_hands

    raw_world = [SimpleNamespace(x=0.01 * i, y=-0.01, z=0.02, visibility=0.9) for i in range(21)]
    hands = hands_from_raw(
        [_raw_hand()],
        [[SimpleNamespace(category_name="Right", score=0.9)]],
        swap_handedness=False,
        raw_hand_world_landmarks=[raw_world],
    )
    hand = hands[0]
    assert len(hand["world_landmarks"]) == 21
    assert hand["world_landmarks"][10]["x"] == 0.1
    mirrored = mirror_hands(hands)[0]
    # 2D x = 1 - x；3D 世界 x = -x
    assert abs(mirrored["landmarks"][0]["x"] - (1.0 - hand["landmarks"][0]["x"])) < 1e-6
    assert mirrored["world_landmarks"][10]["x"] == -0.1
    assert mirrored["world_landmarks"][10]["y"] == hand["world_landmarks"][10]["y"]


def test_mirror_world_points_negates_x_only():
    from app.landmarks.mirror import mirror_world_points

    pts = [{"id": 0, "x": 0.4, "y": -0.3, "z": 0.2}, {"id": 1, "x": -0.1, "y": 0.5, "z": -0.6}]
    out = mirror_world_points(pts)
    assert out[0] == {"id": 0, "x": -0.4, "y": -0.3, "z": 0.2}
    assert out[1] == {"id": 1, "x": 0.1, "y": 0.5, "z": -0.6}
