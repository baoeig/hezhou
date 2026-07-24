# -*- coding: utf-8 -*-
"""
通知渠道管理 API
"""
import json
from typing import List, Optional
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from database import get_db
import notifier

router = APIRouter(prefix="/api/notifications", tags=["notifications"])


class ChannelCreate(BaseModel):
    name: str
    type: str  # 'wechat', 'feishu', 'telegram', 'dingtalk', 'webhook'
    config: dict
    msg_type: str = "card"  # 'card', 'text', 'markdown'
    events: List[str] = ["sms", "call", "online", "offline"]
    devices: List[str] = ["*"]
    enabled: bool = True


class ChannelUpdate(BaseModel):
    name: Optional[str] = None
    type: Optional[str] = None
    config: Optional[dict] = None
    msg_type: Optional[str] = None
    events: Optional[List[str]] = None
    devices: Optional[List[str]] = None
    enabled: Optional[bool] = None


class TestChannelReq(BaseModel):
    type: str
    config: dict
    test_type: str = "test"
    message: str = ""


# ------------------------------------------------------------------
# GET /api/notifications/channels — 获取所有通知渠道
# ------------------------------------------------------------------
@router.get("/channels")
async def list_channels():
    db = await get_db()
    cursor = await db.execute(
        "SELECT * FROM notification_channels ORDER BY id DESC"
    )
    rows = await cursor.fetchall()
    result = []
    for r in rows:
        item = dict(r)
        try:
            item["config"] = json.loads(item["config"])
        except Exception:
            item["config"] = {}
        try:
            item["events"] = json.loads(item["events"])
        except Exception:
            item["events"] = ["sms", "call", "online", "offline"]
        try:
            item["devices"] = json.loads(item.get("devices", '["*"]'))
        except Exception:
            item["devices"] = ["*"]
        item["msg_type"] = item.get("msg_type", "card")
        item["enabled"] = bool(item["enabled"])
        result.append(item)
    return {"channels": result}


# ------------------------------------------------------------------
# POST /api/notifications/channels — 创建新通知渠道
# ------------------------------------------------------------------
@router.post("/channels")
async def create_channel(body: ChannelCreate):
    db = await get_db()
    # 确保 config 中包含 msg_type 供 notifier 快速提取
    cfg = body.config.copy()
    cfg["msg_type"] = body.msg_type
    config_json = json.dumps(cfg, ensure_ascii=False)
    events_json = json.dumps(body.events, ensure_ascii=False)
    devices_json = json.dumps(body.devices, ensure_ascii=False)
    cursor = await db.execute(
        """INSERT INTO notification_channels (name, type, config, msg_type, events, devices, enabled)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        (body.name, body.type, config_json, body.msg_type, events_json, devices_json, 1 if body.enabled else 0),
    )
    await db.commit()
    return {"ok": True, "id": cursor.lastrowid}


# ------------------------------------------------------------------
# PUT /api/notifications/channels/{id} — 更新通知渠道
# ------------------------------------------------------------------
@router.put("/channels/{channel_id}")
async def update_channel(channel_id: int, body: ChannelUpdate):
    db = await get_db()
    cursor = await db.execute(
        "SELECT * FROM notification_channels WHERE id = ?", (channel_id,)
    )
    row = await cursor.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="通知渠道不存在")

    name = body.name if body.name is not None else row["name"]
    ch_type = body.type if body.type is not None else row["type"]
    msg_type = body.msg_type if body.msg_type is not None else row.get("msg_type", "card")
    
    if body.config is not None:
        cfg = body.config.copy()
        cfg["msg_type"] = msg_type
        config_json = json.dumps(cfg, ensure_ascii=False)
    else:
        config_json = row["config"]

    events_json = json.dumps(body.events, ensure_ascii=False) if body.events is not None else row["events"]
    devices_json = json.dumps(body.devices, ensure_ascii=False) if body.devices is not None else row.get("devices", '["*"]')
    enabled = (1 if body.enabled else 0) if body.enabled is not None else row["enabled"]

    await db.execute(
        """UPDATE notification_channels
           SET name = ?, type = ?, config = ?, msg_type = ?, events = ?, devices = ?, enabled = ?
           WHERE id = ?""",
        (name, ch_type, config_json, msg_type, events_json, devices_json, enabled, channel_id),
    )
    await db.commit()
    return {"ok": True}


# ------------------------------------------------------------------
# DELETE /api/notifications/channels/{id} — 删除通知渠道
# ------------------------------------------------------------------
@router.delete("/channels/{channel_id}")
async def delete_channel(channel_id: int):
    db = await get_db()
    await db.execute(
        "DELETE FROM notification_channels WHERE id = ?", (channel_id,)
    )
    await db.commit()
    return {"ok": True}


# ------------------------------------------------------------------
# POST /api/notifications/test — 发送测试通知
# ------------------------------------------------------------------
@router.post("/test")
async def test_notification(body: TestChannelReq):
    ok, msg = await notifier.test_channel(body.type, body.config, test_type=body.test_type, message=body.message)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"ok": True, "message": msg}


# ------------------------------------------------------------------
# POST /api/notifications/channels/{id}/test — 测试保存的渠道
# ------------------------------------------------------------------
@router.post("/channels/{channel_id}/test")
async def test_saved_channel(channel_id: int, test_type: str = "test"):
    db = await get_db()
    cursor = await db.execute(
        "SELECT * FROM notification_channels WHERE id = ?", (channel_id,)
    )
    row = await cursor.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="通知渠道不存在")
    try:
        cfg = json.loads(row["config"])
    except Exception:
        cfg = {}
    ok, msg = await notifier.test_channel(row["type"], cfg, test_type=test_type)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"ok": True, "message": msg}
