# -*- coding: utf-8 -*-
"""
WebSocket 实时推送
"""
import json
import logging
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

router = APIRouter(tags=["websocket"])
logger = logging.getLogger("ws")


class ConnectionManager:
    """WebSocket 连接管理器"""

    def __init__(self):
        self.active: list[WebSocket] = []

    async def connect(self, ws: WebSocket):
        await ws.accept()
        self.active.append(ws)
        logger.info(f"WebSocket 已连接 (当前 {len(self.active)} 个)")

    def disconnect(self, ws: WebSocket):
        if ws in self.active:
            self.active.remove(ws)
        logger.info(f"WebSocket 已断开 (当前 {len(self.active)} 个)")

    async def broadcast(self, event_type: str, data: dict):
        """向所有已连接的客户端广播事件"""
        message = json.dumps(
            {"type": event_type, "data": data, "ts": __import__("time").time()},
            ensure_ascii=False,
            default=str,
        )
        disconnected = []
        for ws in self.active:
            try:
                await ws.send_text(message)
            except Exception:
                disconnected.append(ws)
        for ws in disconnected:
            self.disconnect(ws)

    async def send_to(self, ws: WebSocket, event_type: str, data: dict):
        """向单个客户端发送"""
        message = json.dumps(
            {"type": event_type, "data": data},
            ensure_ascii=False,
            default=str,
        )
        try:
            await ws.send_text(message)
        except Exception:
            self.disconnect(ws)


ws_manager = ConnectionManager()


@router.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    await ws_manager.connect(ws)
    try:
        while True:
            # 接收客户端消息 (如心跳)
            data = await ws.receive_text()
            if data == "ping":
                await ws_manager.send_to(ws, "pong", {})
    except WebSocketDisconnect:
        ws_manager.disconnect(ws)
    except Exception:
        ws_manager.disconnect(ws)
