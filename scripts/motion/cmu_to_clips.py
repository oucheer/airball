"""Retarget CMU basketball mocap (BVH) onto the 17-bone web athlete rig.

Source clips (CMU Graphics Lab Motion Capture Database, subject 6 "Dribble,
shoot basketball", BVH conversion by csharma/bvh):
    data/mocap/cmu/06_06.bvh  backward dribble  -> one 0.8 s dribble loop
    data/mocap/cmu/06_15.bvh  dribble + jump shot -> in-place jump-shot clip

Output: desktop-client/web/src/interaction/motionClips.js with per-frame local
quaternions [x, y, z, w] for the 17 engine bones plus a vertical hips offset.
See docs/web-pose-training.md section 10 for the retargeting details.
"""
from __future__ import annotations

import json
import math
import os
import re
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
from bvh import BVH  # noqa: E402

SHAPE_JS = os.path.join(ROOT, "desktop-client", "web", "src", "interaction", "athleteShape.js")
OUT_JS = os.path.join(ROOT, "desktop-client", "web", "src", "interaction", "motionClips.js")
CMU_DIR = os.path.join(ROOT, "data", "mocap", "cmu")

BONE_ORDER = [
    "hips", "spine", "chest", "neck", "head",
    "upperArmL", "forearmL", "handL",
    "upperArmR", "forearmR", "handR",
    "thighL", "shinL", "footL",
    "thighR", "shinR", "footR",
]
PARENTS = {
    "hips": None, "spine": "hips", "chest": "spine", "neck": "chest", "head": "neck",
    "upperArmL": "chest", "forearmL": "upperArmL", "handL": "forearmL",
    "upperArmR": "chest", "forearmR": "upperArmR", "handR": "forearmR",
    "thighL": "hips", "shinL": "thighL", "footL": "shinL",
    "thighR": "hips", "shinR": "thighR", "footR": "shinR",
}

# Engine bone -> (CMU joint for the bone, CMU child joint giving its direction).
# Engine "R" lives at +X (the character's own left); CMU Left* is at +X too.
LIMB_CHAIN = {
    "upperArmL": ("RightArm", "RightForeArm"),
    "forearmL": ("RightForeArm", "RightHand"),
    "handL": ("RightHand", "RightHandIndex1"),
    "upperArmR": ("LeftArm", "LeftForeArm"),
    "forearmR": ("LeftForeArm", "LeftHand"),
    "handR": ("LeftHand", "LeftHandIndex1"),
    "thighL": ("RightUpLeg", "RightLeg"),
    "shinL": ("RightLeg", "RightFoot"),
    "footL": ("RightFoot", "RightToeBase"),
    "thighR": ("LeftUpLeg", "LeftLeg"),
    "shinR": ("LeftLeg", "LeftFoot"),
    "footR": ("LeftFoot", "LeftToeBase"),
}
TORSO_CHAIN = {
    "hips": "Hips",
    "spine": "Spine",
    "chest": "Spine1",
    "neck": "Neck",
    "head": "Head",
}
SEG_OF = {
    "upperArmL": ("upperArm", "L"), "forearmL": ("forearm", "L"), "handL": ("hand", "L"),
    "upperArmR": ("upperArm", "R"), "forearmR": ("forearm", "R"), "handR": ("hand", "R"),
    "thighL": ("thigh", "L"), "shinL": ("shin", "L"), "footL": ("foot", "L"),
    "thighR": ("thigh", "R"), "shinR": ("shin", "R"), "footR": ("foot", "R"),
}


# ---------------------------------------------------------------------------
# Minimal quaternion math (numpy, xyzw convention)
# ---------------------------------------------------------------------------
def q_from_mat(m: np.ndarray) -> np.ndarray:
    t = float(np.trace(m))
    if t > 0:
        s = math.sqrt(t + 1.0) * 2
        return np.array([(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, 0.25 * s])
    i = int(np.argmax(np.diag(m)))
    j, k = (i + 1) % 3, (i + 2) % 3
    s = math.sqrt(max(1e-12, 1 + m[i, i] - m[j, j] - m[k, k])) * 2
    q = np.zeros(4)
    q[3] = (m[k, j] - m[j, k]) / s
    q[i] = 0.25 * s
    q[j] = (m[j, i] + m[i, j]) / s
    q[k] = (m[k, i] + m[i, k]) / s
    return q


def q_norm(q: np.ndarray) -> np.ndarray:
    n = float(np.linalg.norm(q))
    return q / n if n > 1e-12 else np.array([0.0, 0.0, 0.0, 1.0])


def q_mul(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return np.array([
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ])


def q_conj(q: np.ndarray) -> np.ndarray:
    return np.array([-q[0], -q[1], -q[2], q[3]])


def q_rot(q: np.ndarray, v: np.ndarray) -> np.ndarray:
    u = q[:3]
    s = q[3]
    t = 2.0 * np.cross(u, v)
    return v + s * t + np.cross(u, t)


def q_slerp(a: np.ndarray, b: np.ndarray, t: float) -> np.ndarray:
    d = float(np.dot(a, b))
    if d < 0:
        b = -b
        d = -d
    if d > 0.9995:
        return q_norm(a + (b - a) * t)
    th = math.acos(max(-1.0, min(1.0, d)))
    s = math.sin(th)
    return q_norm(a * (math.sin((1 - t) * th) / s) + b * (math.sin(t * th) / s))


def q_from_to(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    a = a / max(1e-9, np.linalg.norm(a))
    b = b / max(1e-9, np.linalg.norm(b))
    d = float(np.dot(a, b))
    if d > 0.999999:
        return np.array([0.0, 0.0, 0.0, 1.0])
    if d < -0.999999:
        axis = np.cross(a, np.array([1.0, 0.0, 0.0]))
        if np.linalg.norm(axis) < 1e-3:
            axis = np.cross(a, np.array([0.0, 1.0, 0.0]))
        axis /= np.linalg.norm(axis)
        return np.array([axis[0], axis[1], axis[2], 0.0])
    c = np.cross(a, b)
    return q_norm(np.array([c[0], c[1], c[2], 1.0 + d]))


# ---------------------------------------------------------------------------
# Athlete rig rest data
# ---------------------------------------------------------------------------
def load_shape():
    text = open(SHAPE_JS, encoding="utf-8").read()
    rest = json.loads(re.search(r"export const REST = (\{.*?\});", text).group(1))
    dirs = json.loads(re.search(r"export const DIRS = (\{.*?\});", text).group(1))
    return rest, dirs


class Rig:
    def __init__(self):
        rest, dirs = load_shape()
        self.rest = {k: np.array(v, dtype=float) for k, v in rest.items()}
        self.dirs = {seg: {k: np.array(v, dtype=float) / np.linalg.norm(v) for k, v in per.items()}
                     for seg, per in dirs.items()}
        self.local = {}
        for b in BONE_ORDER:
            p = PARENTS[b]
            self.local[b] = self.rest[b] if p is None else self.rest[b] - self.rest[p]

    def fk(self, local_q: dict[str, np.ndarray], hips_world: np.ndarray):
        world_q, world_p = {}, {}
        for b in BONE_ORDER:
            p = PARENTS[b]
            if p is None:
                world_q[b] = local_q[b]
                world_p[b] = hips_world.copy()
            else:
                world_q[b] = q_mul(world_q[p], local_q[b])
                world_p[b] = world_p[p] + q_rot(world_q[p], self.local[b])
        return world_p, world_q


def parse_cmu_scale(bvh: BVH, rig: Rig) -> float:
    """Metres per CMU unit, from the source leg chain vs the engine leg chain."""
    off = bvh.joints
    up = bvh.index("LeftUpLeg")
    leg = bvh.index("LeftLeg")
    foot = bvh.index("LeftFoot")
    src = np.linalg.norm(off[leg].offset) + np.linalg.norm(off[foot].offset)
    dst = np.linalg.norm(rig.rest["shinL"] - rig.rest["thighL"]) + np.linalg.norm(rig.rest["footL"] - rig.rest["shinL"])
    return dst / src


SRC_TOE = ("LeftToeBase", "RightToeBase")


def retarget_frame(bvh: BVH, frame: int, rig: Rig, scale: float, hip_ref: float,
                   r0: dict[str, np.ndarray], yaw_fix: float = 0.0):
    """Return (local quats for 17 engine bones, raw vertical hips delta, source toe height).

    The raw delta only carries the vertical component of the CMU root motion;
    ground contact / airborne clearance is solved later in extract_clip().
    yaw_fix rotates the root about +Y so the engine character faces +Z.
    """
    pos, rot = bvh.world_frames(frame)
    idx = {n: bvh.index(n) for n in {v for pair in LIMB_CHAIN.values() for v in pair}}
    jidx = {n: bvh.index(n) for n in TORSO_CHAIN.values()}

    # Torso + head: world-space delta from the T-pose (rest) of each CMU joint.
    delta = {b: q_from_mat(rot[jidx[j]] @ r0[j].T) for b, j in TORSO_CHAIN.items()}
    world_q = {b: delta[b] for b in TORSO_CHAIN}
    local_q: dict[str, np.ndarray] = {}
    for b in ("hips", "spine", "chest", "neck", "head"):
        p = PARENTS[b]
        local_q[b] = q_norm(world_q[b] if p is None else q_mul(q_conj(world_q[p]), world_q[b]))
    if abs(yaw_fix) > 1e-9:
        half = 0.5 * yaw_fix
        local_q["hips"] = q_norm(q_mul(np.array([0.0, math.sin(half), 0.0, math.cos(half)]), local_q["hips"]))

    # Limbs: align the engine rest direction with the CMU segment direction.
    for b, (j, child) in LIMB_CHAIN.items():
        d = pos[idx[child]] - pos[idx[j]]
        seg, side = SEG_OF[b]
        world_q[b] = q_from_to(rig.dirs[seg][side], d)
        local_q[b] = q_mul(q_conj(world_q[PARENTS[b]]), world_q[b])

    hips_y_src = pos[jidx["Hips"]][1]
    dy_raw = (hips_y_src - hip_ref) * scale
    toe_y = min(float(pos[bvh.index(n)][1]) for n in SRC_TOE)
    return local_q, dy_raw, toe_y


def _lowest_foot(rig: Rig, local_q: dict[str, np.ndarray], dy: float) -> float:
    hw = rig.rest["hips"] + np.array([0.0, dy, 0.0])
    wp, _ = rig.fk(local_q, hw)
    return float(min(wp["footL"][1], wp["footR"][1]))


def facing_yaw(bvh: BVH, frame: int, r0_hips: np.ndarray) -> float:
    """Horizontal facing angle (radians, 0 = +Z) of the CMU character at a frame."""
    _, rot = bvh.world_frames(frame)
    fwd = (rot[bvh.index("Hips")] @ r0_hips.T) @ np.array([0.0, 0.0, 1.0])
    return math.atan2(float(fwd[0]), float(fwd[2]))


def extract_clip(bvh_path: str, frames: list[int], rig: Rig, smooth: int = 3, yaw_frames: list[int] | None = None):
    bvh = BVH(bvh_path)
    scale = parse_cmu_scale(bvh, rig)
    r0 = {}
    _, rot0 = bvh.world_frames(0)
    for j in TORSO_CHAIN.values():
        r0[j] = rot0[bvh.index(j)]
    ih = bvh.index("Hips")
    hip_ref = float(np.mean([bvh.world_frames(f)[0][ih][1] for f in range(1, 16)]))
    ref = yaw_frames or frames
    yaw_fix = -float(np.mean([facing_yaw(bvh, f, r0["Hips"]) for f in ref]))

    floor = float(min(rig.rest["footL"][1], rig.rest["footR"][1]))
    f_lo = min(frames) - 4
    f_hi = max(frames) + 4
    raw_q = {b: [] for b in BONE_ORDER}
    raw_dy, toe_heights, lows = [], [], []
    for f in range(f_lo, f_hi + 1):
        q, dy_raw, toe_y = retarget_frame(bvh, f, rig, scale, hip_ref, r0, yaw_fix)
        for b in BONE_ORDER:
            qb = q[b]
            if raw_q[b] and np.dot(qb, raw_q[b][-1]) < 0:
                qb = -qb
            raw_q[b].append(qb)
        raw_dy.append(dy_raw)
        toe_heights.append(toe_y)
        lows.append(_lowest_foot(rig, q, dy_raw))

    # Ground the clip on the source's toe height profile: grounded when the
    # source toes touch their lowest point in the window, airborne otherwise.
    toe_ground = min(toe_heights)
    dy_ground = [raw_dy[k] + floor + max(0.0, toe_heights[k] - toe_ground) * scale - lows[k]
                 for k in range(len(raw_dy))]

    # Smooth at the 120 fps source rate, then resample to the output frames.
    kernel = np.array([1.0, 4.0, 6.0, 4.0, 1.0]) / 16.0
    r = len(kernel) // 2
    sm_dy = np.array(dy_ground)
    sm_dy[r:-r] = np.convolve(sm_dy, kernel, mode="valid")
    out = {}
    for b in BONE_ORDER:
        arr = np.array(raw_q[b])
        sm = arr.copy()
        r2 = smooth // 2
        for k in range(r2, len(arr) - r2):
            acc = np.zeros(4)
            for j in range(-r2, r2 + 1):
                acc += arr[k + j] * (1.0 if j == 0 else 0.5)
            sm[k] = q_norm(acc)
        sm = sm.copy()
        for k in range(r, len(arr) - r):
            w = np.zeros(4)
            for j in range(-r, r + 1):
                w += kernel[j + r] * sm[k + j]
            sm[k] = q_norm(w)
        out[b] = [sm[f - f_lo] for f in frames]

    dy_out = []
    for f in frames:
        lq = {b: out[b][frames.index(f)] for b in BONE_ORDER}
        dy = float(sm_dy[f - f_lo])
        dy += max(0.0, floor - _lowest_foot(rig, lq, dy))  # never sink below the floor
        dy_out.append(dy)
    return out, dy_out, scale, math.degrees(yaw_fix)


def sample_frames(first: int, last: int, step: int) -> list[int]:
    frames = list(range(first, last + 1, step))
    if frames[-1] != last:
        frames.append(last)
    return frames


def clip_to_js(name: str, fps: float, loop: bool, out: dict, dy: list[float], extra: dict) -> str:
    meta = {
        "fps": fps,
        "frames": len(dy),
        "loop": loop,
        "duration": round(len(dy) / fps, 4),
    }
    meta.update(extra)
    lines = [f"  {name}: {{"]
    lines.append("    " + json.dumps(meta)[1:-1] + ",")
    lines.append("    hipsDy: [" + ", ".join(f"{v:.4f}" for v in dy) + "],")
    lines.append("    bones: {")
    for b in BONE_ORDER:
        vals = []
        for q in out[b]:
            vals.append("[" + ",".join(f"{float(c):.5f}" for c in q) + "]")
        lines.append(f"      {b}: [" + ",".join(vals) + "],")
    lines.append("    },")
    lines.append("  },")
    return "\n".join(lines)


def main() -> None:
    rig = Rig()
    dribble_frames = sample_frames(105, 197, 4)   # 06_06, 0.8 s cycle, 30 fps
    shot_frames = sample_frames(268, 420, 4)      # 06_15, crouch -> jump -> release -> land
    drib_q, drib_dy, s6, yaw6 = extract_clip(os.path.join(CMU_DIR, "06_06.bvh"), dribble_frames, rig)
    # Align the release frame (f350) of the jump shot with the engine's +Z forward.
    shot_q, shot_dy, s15, yaw15 = extract_clip(
        os.path.join(CMU_DIR, "06_15.bvh"), shot_frames, rig, yaw_frames=[346, 348, 350, 352, 354])
    release_s = round((350 - 268) / 120.0, 3)

    header = (
        "// Generated by scripts/motion/cmu_to_clips.py - do not edit by hand.\n"
        "// Motion source: CMU Graphics Lab Motion Capture Database, subject 6\n"
        "// (\"Dribble, shoot basketball\"), BVH conversion via github.com/Shriinivas/cmubvh.\n"
        "// CMU terms: free for research and commercial products; do not resell the data itself.\n"
        "// Per-frame local quaternions [x, y, z, w] for the 17 engine bones, plus a\n"
        "// vertical hips offset (metres) relative to the standing rest pelvis height.\n"
        "export const MOTION_CLIPS = {\n"
    )
    body = "\n".join([
        clip_to_js("dribble", 30.0, True, drib_q, drib_dy,
                   {"source": "CMU 06_06 f105-197", "meterPerUnit": round(s6, 5), "yawFixDeg": round(yaw6, 2)}),
        clip_to_js("shot", 30.0, False, shot_q, shot_dy,
                   {"source": "CMU 06_15 f268-420", "release": release_s, "meterPerUnit": round(s15, 5), "yawFixDeg": round(yaw15, 2)}),
    ])
    os.makedirs(os.path.dirname(OUT_JS), exist_ok=True)
    with open(OUT_JS, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(header + body + "\n};\n")

    # Diagnostics
    print(f"[clips] dribble frames={len(dribble_frames)} dur={len(dribble_frames)/30:.2f}s dy[{min(drib_dy):+.3f},{max(drib_dy):+.3f}]")
    print(f"[clips] shot    frames={len(shot_frames)} dur={len(shot_frames)/30:.2f}s release={release_s}s dy[{min(shot_dy):+.3f},{max(shot_dy):+.3f}]")
    print(f"[clips] yawFix dribble={yaw6:+.1f}deg shot={yaw15:+.1f}deg")
    for label, q, dy in (("dribble", drib_q, drib_dy), ("shot", shot_q, shot_dy)):
        for si, name in ((0, "first"), (len(dy) // 2, "mid"), (len(dy) - 1, "last")):
            lq = {b: q[b][si] for b in BONE_ORDER}
            hw = rig.rest["hips"] + np.array([0, dy[si], 0])
            wp, _ = rig.fk(lq, hw)
            print(f"  {label} {name:5s} f{si:02d} hipsY={wp['hips'][1]:.3f} handL=({wp['handL'][0]:.2f},{wp['handL'][1]:.2f},{wp['handL'][2]:.2f}) "
                  f"handR=({wp['handR'][0]:.2f},{wp['handR'][1]:.2f},{wp['handR'][2]:.2f}) feetY={min(wp['footL'][1], wp['footR'][1]):.3f}")
    print("[clips] wrote", OUT_JS, os.path.getsize(OUT_JS), "bytes")


if __name__ == "__main__":
    main()
