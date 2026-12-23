"""AI Air Basketball 视觉服务 HTTP/WS 入口（仅绑定 127.0.0.1）。"""
from __future__ import annotations

import asyncio
import time
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from app.camera.manager import CameraManager
from app.config.settings import load_configs, log_dir, public_config
from app.diagnostics.errors import ErrorCode, ServiceError, error_payload
from app.diagnostics.logging_setup import setup_logging
from app.diagnostics.metrics import Metrics
from app.pipeline.worker import SCHEMA_VERSION, VisionPipeline
from app.preview.cache import PreviewCache
from app.transport.ws_hub import WebSocketHub

SERVICE_VERSION = "1.0.0"


class ServiceState:
    def __init__(self) -> None:
        self.configs = load_configs(force=True)
        self.logger = setup_logging(self.configs["vision"]["diagnostics"].get("log_level", "INFO"))
        self.metrics = Metrics(window_sec=10.0)
        self.preview_cache = PreviewCache()
        self.camera = CameraManager(self.configs["vision"]["camera"], self.metrics, self.logger)
        self.hub: WebSocketHub | None = None
        self.pipeline: VisionPipeline | None = None

    def start(self, loop: asyncio.AbstractEventLoop) -> None:
        self.hub = WebSocketHub(loop, self.metrics, self.logger)
        self.pipeline = VisionPipeline(
            self.configs, self.camera, self.metrics, self.preview_cache, self.hub, self.logger
        )
        self.pipeline.start()
        self.logger.info(
            "vision service started (version=%s, log_dir=%s, configs=%s)",
            SERVICE_VERSION, log_dir(), list(k for k in self.configs if not k.startswith("_")),
        )

    def shutdown(self) -> None:
        if self.pipeline is not None:
            self.pipeline.stop()
        self.camera.stop()
        self.logger.info("vision service stopped")


@asynccontextmanager
async def lifespan(app: FastAPI):
    state = ServiceState()
    app.state.svc = state
    state.start(asyncio.get_running_loop())
    try:
        yield
    finally:
        state.shutdown()


app = FastAPI(title="AI Air Basketball Vision Service", version=SERVICE_VERSION, lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[],
    allow_origin_regex=r"^https?://(127\.0\.0\.1|localhost)(:\d+)?$",
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["X-Frame-Id", "X-Capture-Timestamp-Ms", "X-Preview-Seq"],
)


def svc(request: Request) -> ServiceState:
    return request.app.state.svc


@app.exception_handler(ServiceError)
async def service_error_handler(_: Request, exc: ServiceError) -> JSONResponse:
    return JSONResponse(status_code=exc.http_status, content=exc.to_dict())


@app.exception_handler(RequestValidationError)
async def validation_error_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(
        status_code=400,
        content=error_payload(ErrorCode.INVALID_REQUEST, f"请求参数校验失败: {exc.errors()[:3]}"),
    )


@app.exception_handler(Exception)
async def unhandled_error_handler(request: Request, exc: Exception) -> JSONResponse:
    try:
        request.app.state.svc.logger.exception("unhandled error: %s", exc)
    except Exception:  # noqa: BLE001
        pass
    return JSONResponse(status_code=500, content=error_payload(ErrorCode.INTERNAL_ERROR, str(exc)))


# ---------- 请求模型 ----------
class CameraStartRequest(BaseModel):
    device_id: int | None = None
    width: int | None = None
    height: int | None = None
    target_fps: int | None = None
    mirror_preview: bool | None = None


def _validate_start(req: CameraStartRequest) -> None:
    if req.device_id is not None and (req.device_id < 0 or req.device_id > 16):
        raise ServiceError(ErrorCode.INVALID_REQUEST, f"device_id 超出范围: {req.device_id}")
    if req.width is not None and not (160 <= req.width <= 3840):
        raise ServiceError(ErrorCode.INVALID_REQUEST, f"width 超出范围: {req.width}")
    if req.height is not None and not (120 <= req.height <= 2160):
        raise ServiceError(ErrorCode.INVALID_REQUEST, f"height 超出范围: {req.height}")
    if req.target_fps is not None and not (5 <= req.target_fps <= 60):
        raise ServiceError(ErrorCode.INVALID_REQUEST, f"target_fps 超出范围: {req.target_fps}")


# ---------- HTTP 接口 ----------
@app.get("/")
async def root() -> dict[str, Any]:
    return {"service": "ai-air-basketball-vision", "version": SERVICE_VERSION, "docs": "/health"}


@app.get("/health")
async def health(request: Request) -> dict[str, Any]:
    state = svc(request)
    snapshot = state.pipeline.health_snapshot()
    snapshot["version"] = SERVICE_VERSION
    snapshot["ws_clients"] = state.hub.client_count if state.hub else 0
    return snapshot


@app.get("/v1/cameras")
async def cameras(request: Request) -> dict[str, Any]:
    state = svc(request)
    devices = await run_in_threadpool(state.camera.list_devices)
    status = state.camera.status()
    return {
        "cameras": devices,
        "running": bool(status.get("connected")),
        "selected": status.get("device_id"),
        "error": status.get("error"),
    }


@app.post("/v1/camera/start")
async def camera_start(request: Request, req: CameraStartRequest | None = None) -> dict[str, Any]:
    state = svc(request)
    req = req or CameraStartRequest()
    _validate_start(req)
    await run_in_threadpool(
        state.camera.start,
        req.device_id,
        req.width,
        req.height,
        req.target_fps,
        req.mirror_preview,
    )
    state.logger.info(
        "camera start requested: device=%s %sx%s mirror=%s",
        req.device_id, req.width, req.height, req.mirror_preview,
    )
    snapshot = state.pipeline.health_snapshot()
    snapshot["version"] = SERVICE_VERSION
    return snapshot


@app.post("/v1/camera/stop")
async def camera_stop(request: Request) -> dict[str, Any]:
    state = svc(request)
    await run_in_threadpool(state.camera.stop)
    state.preview_cache.clear()
    state.metrics.set_error(None)
    snapshot = state.pipeline.health_snapshot()
    snapshot["version"] = SERVICE_VERSION
    return snapshot


@app.get("/v1/preview.jpg")
async def preview(request: Request) -> Response:
    state = svc(request)
    item = state.preview_cache.get()
    # 摄像头停止或断开后不再提供旧预览，避免界面误以为仍在采集
    if item is None or not state.camera.connected:
        raise ServiceError(ErrorCode.PREVIEW_NOT_AVAILABLE, "暂无预览画面", http_status=503)
    headers = {
        "X-Frame-Id": str(item["frame_id"]),
        "X-Capture-Timestamp-Ms": str(item["capture_ts_ms"]),
        "X-Preview-Seq": str(item["seq"]),
        "Cache-Control": "no-store, no-cache, must-revalidate",
        "Pragma": "no-cache",
    }
    return Response(content=item["jpeg"], media_type="image/jpeg", headers=headers)


@app.get("/v1/config")
async def config() -> dict[str, Any]:
    cfgs = public_config()
    cfgs["service"] = {"version": SERVICE_VERSION, "schema_version": SCHEMA_VERSION}
    return cfgs


@app.websocket("/v1/landmarks")
async def ws_landmarks(ws: WebSocket) -> None:
    state: ServiceState = ws.app.state.svc
    assert state.hub is not None
    cid = await state.hub.connect(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        pass
    except Exception:  # noqa: BLE001
        pass
    finally:
        await state.hub.disconnect(cid)


@app.get("/v1/training/ping")
async def training_ping() -> dict[str, Any]:
    """训练摘要由桌面客户端本地保存；此接口仅用于连通性检查。"""
    return {"ok": True, "timestamp_ms": int(time.time() * 1000)}
