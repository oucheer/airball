"""Minimal BVH parser and forward-kinematics solver (pure Python + numpy).

Only what the CMU conversion needs: hierarchical JOINT/End Site offsets,
per-joint channel lists (Zrotation Yrotation Xrotation [Xposition Yposition
Zposition]) and frame data. Rotations are returned as world-space 3x3
matrices in the same right-handed Y-up frame as the file.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np

# Channel order convention in BVH: "Zrotation Yrotation Xrotation" means the
# local matrix is Rz * Ry * Rx (applied in the listed order, extrinsic style).
_AXIS = {"X": 0, "Y": 1, "Z": 2}


@dataclass
class Joint:
    name: str
    offset: np.ndarray
    channels: list[str]
    parent: int = -1
    children: list[int] = field(default_factory=list)
    is_end: bool = False

    @property
    def rot_axes(self) -> list[str]:
        return [c[0] for c in self.channels if c.endswith("rotation")]

    @property
    def has_position(self) -> bool:
        return any(c.endswith("position") for c in self.channels)


def _rot(axis: str, deg: float) -> np.ndarray:
    a = math.radians(deg)
    c, s = math.cos(a), math.sin(a)
    if axis == "X":
        return np.array([[1, 0, 0], [0, c, -s], [0, s, c]], dtype=np.float64)
    if axis == "Y":
        return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]], dtype=np.float64)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]], dtype=np.float64)


class BVH:
    def __init__(self, path: str):
        self.joints: list[Joint] = []
        self.frame_time = 1.0 / 120.0
        self.frame_count = 0
        self.raw = None  # (frames, channels) floats, rotations in degrees
        self._parse(path)
        self.channel_index = []
        idx = 0
        for j in self.joints:
            self.channel_index.append((idx, len(j.channels)))
            idx += len(j.channels)
        self.channel_count = idx

    # -- parsing ---------------------------------------------------------
    def _parse(self, path: str) -> None:
        tokens: list[str] = []
        motion_lines: list[str] = []
        in_motion = False
        with open(path, "rb") as fh:
            text = fh.read().decode("utf-8", errors="replace")
        for line in text.splitlines():
            if in_motion:
                motion_lines.append(line)
                continue
            if line.strip() == "MOTION":
                in_motion = True
                continue
            tokens.extend(line.replace("{", " { ").replace("}", " } ").split())

        stack: list[int] = []
        i = 0
        while i < len(tokens):
            tok = tokens[i]
            if tok in ("ROOT", "JOINT"):
                j = Joint(name=tokens[i + 1], offset=np.zeros(3), channels=[],
                          parent=stack[-1] if stack else -1)
                if j.parent >= 0:
                    self.joints[j.parent].children.append(len(self.joints))
                self.joints.append(j)
                i += 2
                continue
            if tok == "End":  # End Site { OFFSET x y z } - leaf, no channels
                off = np.array([float(tokens[i + 4]), float(tokens[i + 5]), float(tokens[i + 6])])
                parent = stack[-1]
                j = Joint(name=f"{self.joints[parent].name}_End", offset=off, channels=[], parent=parent, is_end=True)
                self.joints[parent].children.append(len(self.joints))
                self.joints.append(j)
                i += 8  # End Site { OFFSET x y z }
                continue
            if tok == "{":
                # brace of the joint named just before it
                stack.append(len(self.joints) - 1)
                i += 1
                continue
            if tok == "}":
                if stack:
                    stack.pop()
                i += 1
                continue
            if tok == "OFFSET":
                self.joints[stack[-1]].offset = np.array(
                    [float(tokens[i + 1]), float(tokens[i + 2]), float(tokens[i + 3])])
                i += 4
                continue
            if tok == "CHANNELS":
                n = int(tokens[i + 1])
                self.joints[stack[-1]].channels = tokens[i + 2:i + 2 + n]
                i += 2 + n
                continue
            i += 1

        frames = 0
        data_lines: list[str] = []
        for line in motion_lines:
            s = line.strip()
            if not s:
                continue
            if s.startswith("Frames:"):
                frames = int(s.split(":")[1])
            elif s.startswith("Frame Time:"):
                self.frame_time = float(s.split(":")[1])
            else:
                data_lines.append(s)
        self.frame_count = min(frames, len(data_lines))
        self.raw = np.array([ [float(v) for v in data_lines[k].split()] for k in range(self.frame_count)], dtype=np.float64)

    # -- kinematics ------------------------------------------------------
    def local_rotation(self, frame: int, joint_index: int) -> np.ndarray:
        j = self.joints[joint_index]
        start, count = self.channel_index[joint_index]
        m = np.eye(3)
        c = start
        for ch in j.channels:
            val = self.raw[frame, c]
            if ch.endswith("rotation"):
                m = m @ _rot(ch[0], val)
            c += 1
        return m

    def local_position(self, frame: int, joint_index: int) -> np.ndarray:
        j = self.joints[joint_index]
        start, _ = self.channel_index[joint_index]
        p = j.offset.copy()
        for k, ch in enumerate(j.channels):
            if ch.endswith("position"):
                p[_AXIS[ch[0]]] = self.raw[frame, start + k]
        return p

    def world_frames(self, frame: int) -> tuple[np.ndarray, np.ndarray]:
        """Return (positions[n,3], rotations[n,3,3]) in world space."""
        n = len(self.joints)
        pos = np.zeros((n, 3))
        rot = np.zeros((n, 3, 3))
        for i, j in enumerate(self.joints):
            lp = self.local_position(frame, i)
            lr = self.local_rotation(frame, i)
            if j.parent < 0:
                pos[i] = lp
                rot[i] = lr
            else:
                p = j.parent
                pos[i] = pos[p] + rot[p] @ lp
                rot[i] = rot[p] @ lr
        return pos, rot

    def index(self, name: str) -> int:
        for i, j in enumerate(self.joints):
            if j.name == name:
                return i
        raise KeyError(name)
