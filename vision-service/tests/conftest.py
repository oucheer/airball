import os
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
VISION_SERVICE = ROOT / "vision-service"
if str(VISION_SERVICE) not in sys.path:
    sys.path.insert(0, str(VISION_SERVICE))

os.environ.setdefault("AAB_LOG_DIR", str(ROOT / "logs"))
os.environ.setdefault("AAB_CONFIG_DIR", str(ROOT / "config"))


@pytest.fixture()
def fake_capture(monkeypatch):
    """安装假摄像头（可配置可用索引/帧尺寸/失败行为）。"""
    import numpy as np

    class FakeCapture:
        config = {
            "available": {0},
            "size": (480, 640),
            "fail_reads": False,
            "fail_open": False,
        }
        instances: list["FakeCapture"] = []

        def __init__(self, index=0, backend=0):
            self.index = index
            self.backend = backend
            self.released = False
            self._reads = 0
            self._w, self._h = FakeCapture.config["size"][1], FakeCapture.config["size"][0]
            self.opened = (not FakeCapture.config["fail_open"]) and index in FakeCapture.config["available"]
            FakeCapture.instances.append(self)

        def isOpened(self):
            return self.opened

        def set(self, prop, value):
            if prop == 3:  # CAP_PROP_FRAME_WIDTH
                self._w = int(value)
            elif prop == 4:  # CAP_PROP_FRAME_HEIGHT
                self._h = int(value)
            return True

        def read(self):
            import time

            time.sleep(0.004)
            self._reads += 1
            if FakeCapture.config["fail_reads"]:
                return False, None
            frame = np.zeros((self._h, self._w, 3), dtype=np.uint8)
            frame[:] = (40, 60, 80)
            return True, frame

        def release(self):
            self.released = True

    FakeCapture.instances = []
    import app.camera.manager as manager_mod

    monkeypatch.setattr(manager_mod.cv2, "VideoCapture", FakeCapture)
    monkeypatch.setattr(manager_mod, "list_camera_names", lambda: ["Fake Camera"])
    return FakeCapture
