"""WebSocket 广播中心：每客户端一个容量为 1 的队列，始终只保留最新消息。"""
from __future__ import annotations

import asyncio
import itertools
from typing import Any


class WebSocketHub:
    def __init__(self, loop: asyncio.AbstractEventLoop, metrics: Any, logger: Any) -> None:
        self._loop = loop
        self.metrics = metrics
        self.logger = logger
        self._clients: dict[int, asyncio.Queue[str]] = {}
        self._tasks: dict[int, asyncio.Task] = {}
        self._last_text: str | None = None
        self._ids = itertools.count(1)

    @property
    def client_count(self) -> int:
        return len(self._clients)

    async def connect(self, ws: Any) -> int:
        await ws.accept()
        cid = next(self._ids)
        queue: asyncio.Queue[str] = asyncio.Queue(maxsize=1)
        self._clients[cid] = queue
        if self._last_text is not None:
            queue.put_nowait(self._last_text)
        self._tasks[cid] = asyncio.create_task(self._sender(ws, queue, cid), name=f"aab-ws-send-{cid}")
        self.logger.info("ws client connected: id=%s total=%s", cid, len(self._clients))
        return cid

    async def disconnect(self, cid: int) -> None:
        self._clients.pop(cid, None)
        task = self._tasks.pop(cid, None)
        if task is not None and not task.done():
            task.cancel()
        self.logger.info("ws client disconnected: id=%s total=%s", cid, len(self._clients))

    async def _sender(self, ws: Any, queue: asyncio.Queue[str], cid: int) -> None:
        try:
            while True:
                text = await queue.get()
                await ws.send_text(text)
                self.metrics.on_ws_sent()
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001
            self.logger.info("ws send failed: id=%s err=%s", cid, exc)
            self._clients.pop(cid, None)

    def publish_threadsafe(self, text: str) -> None:
        try:
            self._loop.call_soon_threadsafe(self._publish, text)
        except RuntimeError:
            pass

    def _publish(self, text: str) -> None:
        self._last_text = text
        for queue in list(self._clients.values()):
            if queue.full():
                try:
                    queue.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                queue.put_nowait(text)
            except asyncio.QueueFull:
                pass
