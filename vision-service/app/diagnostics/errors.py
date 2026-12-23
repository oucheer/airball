"""统一错误码与错误载荷（SPEC §13）。"""
from __future__ import annotations

from typing import Any


class ErrorCode:
    CAMERA_NOT_FOUND = "CAMERA_NOT_FOUND"
    CAMERA_BUSY = "CAMERA_BUSY"
    CAMERA_PERMISSION_DENIED = "CAMERA_PERMISSION_DENIED"
    CAMERA_DISCONNECTED = "CAMERA_DISCONNECTED"
    CAMERA_START_FAILED = "CAMERA_START_FAILED"
    MODEL_LOAD_FAILED = "MODEL_LOAD_FAILED"
    VISION_SERVICE_OFFLINE = "VISION_SERVICE_OFFLINE"
    WS_CONNECTION_LOST = "WS_CONNECTION_LOST"
    NO_PERSON_DETECTED = "NO_PERSON_DETECTED"
    LOW_LANDMARK_CONFIDENCE = "LOW_LANDMARK_CONFIDENCE"
    CALIBRATION_FAILED = "CALIBRATION_FAILED"
    INVALID_CONFIG = "INVALID_CONFIG"
    INVALID_REQUEST = "INVALID_REQUEST"
    PREVIEW_NOT_AVAILABLE = "PREVIEW_NOT_AVAILABLE"
    PORT_IN_USE = "PORT_IN_USE"
    INTERNAL_ERROR = "INTERNAL_ERROR"


RECOVERY_HINTS: dict[str, str] = {
    ErrorCode.CAMERA_NOT_FOUND: "未检测到可用摄像头。请连接 USB 摄像头或确认内置摄像头已启用，然后重试。",
    ErrorCode.CAMERA_BUSY: "摄像头被其他程序占用。请关闭会议/相机/浏览器等正在使用摄像头的程序后重试。",
    ErrorCode.CAMERA_PERMISSION_DENIED: "系统拒绝了摄像头访问权限。请在 Windows 设置 > 隐私和安全性 > 相机 中允许桌面应用访问相机。",
    ErrorCode.CAMERA_DISCONNECTED: "摄像头连接已中断。请重新插入设备或检查连接后重新启动摄像头。",
    ErrorCode.CAMERA_START_FAILED: "摄像头启动失败。请检查设备状态并重试。",
    ErrorCode.MODEL_LOAD_FAILED: "模型文件加载失败。请检查 vision-service/models 下的模型文件是否完整（参见 models/checksums.json）。",
    ErrorCode.VISION_SERVICE_OFFLINE: "视觉服务未运行。请重新运行 start_windows.bat，或查看 logs/vision-service.log。",
    ErrorCode.WS_CONNECTION_LOST: "关键点数据流已断开，动作触发已暂停。客户端会自动重连；若持续失败请重启视觉服务。",
    ErrorCode.NO_PERSON_DETECTED: "未检测到人体。请站到画面中央并保持光线充足。",
    ErrorCode.LOW_LANDMARK_CONFIDENCE: "关键点置信度不足，已暂停动作触发。请调整站位、光线并让手臂完整入镜。",
    ErrorCode.CALIBRATION_FAILED: "校准失败。请保持自然站立、全身/上半身完整入镜后重试。",
    ErrorCode.INVALID_CONFIG: "配置无效，已回退默认值。请检查 config/*.yaml。",
    ErrorCode.INVALID_REQUEST: "请求参数无效。",
    ErrorCode.PREVIEW_NOT_AVAILABLE: "暂无预览画面。请先启动摄像头。",
    ErrorCode.PORT_IN_USE: "服务端口被占用。请关闭占用端口的程序，或修改 config/vision.yaml 中的 server.port。",
    ErrorCode.INTERNAL_ERROR: "服务内部错误。请查看 logs/vision-service.log。",
}


class ServiceError(Exception):
    """带标准错误载荷的服务异常。"""

    def __init__(
        self,
        code: str,
        message: str | None = None,
        recovery_hint: str | None = None,
        http_status: int = 400,
        details: dict[str, Any] | None = None,
    ) -> None:
        self.code = code
        self.message = message or code
        self.recovery_hint = recovery_hint or RECOVERY_HINTS.get(code, "")
        self.http_status = http_status
        self.details = details or {}
        super().__init__(f"{code}: {self.message}")

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "error_code": self.code,
            "message": self.message,
            "recovery_hint": self.recovery_hint,
        }
        if self.details:
            payload["details"] = self.details
        return payload


def error_payload(code: str, message: str | None = None, recovery_hint: str | None = None) -> dict[str, Any]:
    return {
        "error_code": code,
        "message": message or code,
        "recovery_hint": recovery_hint or RECOVERY_HINTS.get(code, ""),
    }
