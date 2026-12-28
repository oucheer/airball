"""Shared window preparation (quality filter + linear interpolation) for training & live demo."""
from __future__ import annotations

import numpy as np

import build_and_train as bt


def prepare_window(sel: list[dict]) -> tuple[np.ndarray, np.ndarray] | None:
    """Quality gate + linear interpolation over bt.WINDOW frames (mirrors bt.build_windows)."""
    T = len(sel)
    if T != bt.WINDOW:
        return None
    miss = [k for k, f in enumerate(sel) if not f["detected"]]
    if miss and (miss[0] == 0 or miss[-1] == T - 1 or len(miss) > 2 or (len(miss) >= 2 and int(np.min(np.diff(miss))) < 3)):
        return None
    norms, hips = [], []
    for f in sel:
        if f["detected"]:
            n, hy = bt.normalize_frame(f["pose"])
            bvis = float(np.mean(n[[11, 12, 13, 14, 15, 16], 2]))
            if bvis < bt.MIN_BODY_VIS - 0.08:
                norms.append(None)
                hips.append(None)
            else:
                norms.append(n)
                hips.append(hy)
        else:
            norms.append(None)
            hips.append(None)
    valid_idx = [k for k, n in enumerate(norms) if n is not None]
    if not valid_idx:
        return None
    for k in range(T):
        if norms[k] is None:
            left = max([v for v in valid_idx if v < k], default=None)
            right = min([v for v in valid_idx if v > k], default=None)
            if left is None or right is None or right - left > 3:
                return None
            alpha = (k - left) / (right - left)
            norms[k] = norms[left] * (1 - alpha) + norms[right] * alpha
            hips[k] = hips[left] * (1 - alpha) + hips[right] * alpha
    return np.stack(norms, axis=0), np.array(hips)
