"""在采集帧上叠加骨架/手部关键点并编码为 JPEG 预览（SPEC §3.4）。

预览与关键点来自同一采集帧；坐标已由 landmarks.mirror 统一到输出约定（mirror_preview 时 x 已翻转），
因此这里只需在 mirror 时翻转画面本身。
"""
from __future__ import annotations

from typing import Any

import cv2
import numpy as np

POSE_CONNECTIONS: list[tuple[int, int]] = [
    (0, 1), (1, 2), (2, 3), (3, 7), (0, 4), (4, 5), (5, 6), (6, 8), (9, 10),
    (11, 12), (11, 23), (12, 24), (23, 24),
    (11, 13), (13, 15), (12, 14), (14, 16),
    (15, 17), (15, 19), (15, 21), (17, 19),
    (16, 18), (16, 20), (16, 22), (18, 20),
    (23, 25), (25, 27), (27, 29), (29, 31), (27, 31),
    (24, 26), (26, 28), (28, 30), (30, 32), (28, 32),
]

HAND_CONNECTIONS: list[tuple[int, int]] = [
    (0, 1), (1, 2), (2, 3), (3, 4),
    (0, 5), (5, 6), (6, 7), (7, 8),
    (5, 9), (9, 10), (10, 11), (11, 12),
    (9, 13), (13, 14), (14, 15), (15, 16),
    (13, 17), (17, 18), (18, 19), (19, 20),
    (0, 17),
]

# BGR 颜色（运动科技风：橙色主色 + 青色追踪色 + 白色骨架）
COLOR_POSE_LINE = (245, 190, 80)
COLOR_POSE_JOINT = (255, 245, 235)
COLOR_HAND_LINE = (212, 214, 56)
COLOR_HAND_JOINT = (255, 255, 255)
COLOR_LEFT = (120, 230, 120)
COLOR_RIGHT = (80, 160, 255)
COLOR_HUD_BG = (28, 20, 14)
COLOR_HUD_TEXT = (235, 235, 235)
COLOR_WARN = (60, 140, 255)


def _pt(p: dict[str, Any], w: int, h: int) -> tuple[int, int]:
    return int(round(float(p.get("x", 0.0)) * (w - 1))), int(round(float(p.get("y", 0.0)) * (h - 1)))


class PreviewRenderer:
    def __init__(self, jpeg_quality: int = 75, max_width: int = 960) -> None:
        self.jpeg_quality = int(jpeg_quality)
        self.max_width = int(max_width)

    def render(
        self,
        frame_bgr: np.ndarray,
        pose_points: list[dict[str, Any]],
        hands: list[dict[str, Any]],
        info: dict[str, Any],
        mirror: bool = False,
    ) -> bytes:
        img = cv2.flip(frame_bgr, 1) if mirror else frame_bgr.copy()
        h, w = img.shape[:2]
        if w > self.max_width > 0:
            scale = self.max_width / float(w)
            img = cv2.resize(img, (self.max_width, int(round(h * scale))), interpolation=cv2.INTER_AREA)
            h, w = img.shape[:2]

        person = bool(info.get("person_detected"))
        if person and len(pose_points) >= 33:
            for a, b in POSE_CONNECTIONS:
                pa, pb = pose_points[a], pose_points[b]
                if float(pa.get("visibility", 0)) < 0.25 or float(pb.get("visibility", 0)) < 0.25:
                    continue
                cv2.line(img, _pt(pa, w, h), _pt(pb, w, h), COLOR_POSE_LINE, 2, cv2.LINE_AA)
            for p in pose_points:
                if float(p.get("visibility", 0)) < 0.25:
                    continue
                cv2.circle(img, _pt(p, w, h), 4, COLOR_POSE_JOINT, -1, cv2.LINE_AA)
                cv2.circle(img, _pt(p, w, h), 4, COLOR_POSE_LINE, 1, cv2.LINE_AA)

        for hand in hands:
            label = hand.get("handedness", "?")
            color = COLOR_LEFT if label == "Left" else COLOR_RIGHT
            pts = hand.get("landmarks", [])
            for a, b in HAND_CONNECTIONS:
                if a < len(pts) and b < len(pts):
                    cv2.line(img, _pt(pts[a], w, h), _pt(pts[b], w, h), COLOR_HAND_LINE, 2, cv2.LINE_AA)
            for p in pts:
                cv2.circle(img, _pt(p, w, h), 3, COLOR_HAND_JOINT, -1, cv2.LINE_AA)
            palm = hand.get("palm_center")
            if palm:
                c = _pt(palm, w, h)
                cv2.circle(img, c, 10, color, 2, cv2.LINE_AA)
                cv2.circle(img, c, 2, color, -1, cv2.LINE_AA)
                tag = f"{'L' if label == 'Left' else 'R'} {float(hand.get('confidence', 0)):.2f}"
                cv2.putText(img, tag, (c[0] + 12, c[1] - 10), cv2.FONT_HERSHEY_SIMPLEX, 0.55, COLOR_HUD_BG, 3, cv2.LINE_AA)
                cv2.putText(img, tag, (c[0] + 12, c[1] - 10), cv2.FONT_HERSHEY_SIMPLEX, 0.55, color, 1, cv2.LINE_AA)

        # HUD 信息条
        bar_h = 34
        overlay = img.copy()
        cv2.rectangle(overlay, (0, 0), (w, bar_h), COLOR_HUD_BG, -1)
        cv2.addWeighted(overlay, 0.62, img, 0.38, 0, img)
        status_text = "TRACKING" if person else "NO PERSON"
        status_color = COLOR_HAND_LINE if person else COLOR_WARN
        fps = float(info.get("capture_fps", 0.0))
        inf = float(info.get("inference_ms", 0.0) or 0.0)
        frame_id = info.get("frame_id", 0)
        cv2.putText(img, f"AI AIR BASKETBALL  #{frame_id}", (10, 23), cv2.FONT_HERSHEY_SIMPLEX, 0.55, COLOR_HUD_TEXT, 1, cv2.LINE_AA)
        cv2.putText(img, status_text, (w // 2 - 60, 23), cv2.FONT_HERSHEY_SIMPLEX, 0.55, status_color, 1, cv2.LINE_AA)
        right_text = f"CAP {fps:.1f} FPS  INF {inf:.0f} ms  {'MIRROR' if mirror else 'RAW'}"
        (tw, _), _ = cv2.getTextSize(right_text, cv2.FONT_HERSHEY_SIMPLEX, 0.5, 1)
        cv2.putText(img, right_text, (w - tw - 10, 23), cv2.FONT_HERSHEY_SIMPLEX, 0.5, COLOR_HUD_TEXT, 1, cv2.LINE_AA)

        ok, buf = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), self.jpeg_quality])
        if not ok:
            raise RuntimeError("JPEG encode failed")
        return buf.tobytes()
