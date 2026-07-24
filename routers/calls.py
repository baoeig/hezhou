# -*- coding: utf-8 -*-
"""
来电管理 API
"""
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from database import get_db
from serial_manager import serial_manager

router = APIRouter(prefix="/api/calls", tags=["calls"])


class DialRequest(BaseModel):
    imei: str
    phone: str


# ------------------------------------------------------------------
# GET /api/calls — 来电记录列表
# ------------------------------------------------------------------
@router.get("")
async def list_calls(
    page: int = Query(1, ge=1),
    size: int = Query(20, ge=1, le=100),
    device_imei: str = Query("", description="按设备 IMEI 筛选"),
    direction: str = Query("", description="incoming / outgoing / missed"),
):
    db = await get_db()
    conditions = []
    params = []

    if device_imei:
        conditions.append(
            "device_id = (SELECT id FROM devices WHERE imei = ?)"
        )
        params.append(device_imei)
    if direction:
        conditions.append("direction = ?")
        params.append(direction)

    where = " AND ".join(conditions) if conditions else "1=1"

    count_cursor = await db.execute(
        f"SELECT COUNT(*) as cnt FROM call_logs WHERE {where}", params
    )
    total = (await count_cursor.fetchone())["cnt"]

    offset = (page - 1) * size
    cursor = await db.execute(
        f"""SELECT c.*, d.imei, d.name as device_name
            FROM call_logs c
            LEFT JOIN devices d ON c.device_id = d.id
            WHERE {where.replace('device_id', 'c.device_id')}
            ORDER BY c.created_at DESC
            LIMIT ? OFFSET ?""",
        params + [size, offset],
    )
    rows = await cursor.fetchall()

    return {
        "calls": [dict(r) for r in rows],
        "total": total,
        "page": page,
        "size": size,
        "pages": (total + size - 1) // size if total > 0 else 1,
    }


# ------------------------------------------------------------------
# POST /api/calls/dial — 拨打电话
# ------------------------------------------------------------------
@router.post("/dial")
async def dial(body: DialRequest):
    dev = serial_manager.get_device_by_imei(body.imei)
    if not dev:
        raise HTTPException(status_code=400, detail="设备不在线")

    ok = serial_manager.send_command(dev.port, f"DIAL:{body.phone}")
    if not ok:
        raise HTTPException(status_code=500, detail="拨号失败")
    return {"ok": True, "message": f"正在拨打 {body.phone}"}


# ------------------------------------------------------------------
# POST /api/calls/hangup — 挂断
# ------------------------------------------------------------------
@router.post("/hangup")
async def hangup(body: DialRequest):
    dev = serial_manager.get_device_by_imei(body.imei)
    if not dev:
        raise HTTPException(status_code=400, detail="设备不在线")

    ok = serial_manager.send_command(dev.port, "HANGUP")
    if not ok:
        raise HTTPException(status_code=500, detail="挂断失败")
    return {"ok": True}


# ------------------------------------------------------------------
# GET /api/calls/stats — 来电统计
# ------------------------------------------------------------------
@router.get("/stats")
async def call_stats():
    db = await get_db()
    cursor = await db.execute(
        """SELECT
               COUNT(*) as total,
               SUM(CASE WHEN direction='incoming' THEN 1 ELSE 0 END) as incoming,
               SUM(CASE WHEN direction='outgoing' THEN 1 ELSE 0 END) as outgoing,
               SUM(CASE WHEN direction='missed' THEN 1 ELSE 0 END) as missed
           FROM call_logs
           WHERE created_at >= datetime('now', '-30 days', 'localtime')"""
    )
    row = await cursor.fetchone()
    return {
        "total": row["total"] or 0,
        "incoming": row["incoming"] or 0,
        "outgoing": row["outgoing"] or 0,
        "missed": row["missed"] or 0,
    }


# ------------------------------------------------------------------
# DELETE /api/calls/{id}
# ------------------------------------------------------------------
@router.delete("/{call_id}")
async def delete_call(call_id: int):
    db = await get_db()
    await db.execute("DELETE FROM call_logs WHERE id = ?", (call_id,))
    await db.commit()
    return {"ok": True}
