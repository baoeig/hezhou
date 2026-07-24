# -*- coding: utf-8 -*-
"""
短信管理 API
"""
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from database import get_db
from serial_manager import serial_manager

router = APIRouter(prefix="/api/sms", tags=["sms"])


class SmsSend(BaseModel):
    imei: str
    to: str
    content: str


# ------------------------------------------------------------------
# GET /api/sms — 短信列表 (分页 + 筛选)
# ------------------------------------------------------------------
@router.get("")
async def list_sms(
    page: int = Query(1, ge=1),
    size: int = Query(20, ge=1, le=100),
    device_imei: str = Query("", description="按设备 IMEI 筛选"),
    direction: str = Query("", description="incoming / outgoing"),
    phone: str = Query("", description="按号码筛选"),
    search: str = Query("", description="搜索短信内容"),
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
    if phone:
        conditions.append("phone LIKE ?")
        params.append(f"%{phone}%")
    if search:
        conditions.append("content LIKE ?")
        params.append(f"%{search}%")

    where = " AND ".join(conditions) if conditions else "1=1"

    # 总数
    count_cursor = await db.execute(
        f"SELECT COUNT(*) as cnt FROM sms_messages WHERE {where}", params
    )
    count_row = await count_cursor.fetchone()
    total = count_row["cnt"]

    # 分页查询
    offset = (page - 1) * size
    cursor = await db.execute(
        f"""SELECT s.*, d.imei, d.name as device_name, d.phone_number as device_phone
            FROM sms_messages s
            LEFT JOIN devices d ON s.device_id = d.id
            WHERE {where.replace('device_id', 's.device_id')}
            ORDER BY s.created_at DESC
            LIMIT ? OFFSET ?""",
        params + [size, offset],
    )
    rows = await cursor.fetchall()

    return {
        "messages": [dict(r) for r in rows],
        "total": total,
        "page": page,
        "size": size,
        "pages": (total + size - 1) // size if total > 0 else 1,
    }


# ------------------------------------------------------------------
# GET /api/sms/stats — 短信统计
# ------------------------------------------------------------------
@router.get("/stats")
async def sms_stats():
    db = await get_db()

    stats = {}
    for label, days in [("today", 0), ("week", 7), ("month", 30)]:
        if days == 0:
            time_filter = "date(created_at) = date('now', 'localtime')"
        else:
            time_filter = f"created_at >= datetime('now', '-{days} days', 'localtime')"

        cursor = await db.execute(
            f"""SELECT
                    COUNT(*) as total,
                    SUM(CASE WHEN direction='incoming' THEN 1 ELSE 0 END) as incoming,
                    SUM(CASE WHEN direction='outgoing' THEN 1 ELSE 0 END) as outgoing
                FROM sms_messages WHERE {time_filter}"""
        )
        row = await cursor.fetchone()
        stats[label] = {
            "total": row["total"] or 0,
            "incoming": row["incoming"] or 0,
            "outgoing": row["outgoing"] or 0,
        }

    return stats


# ------------------------------------------------------------------
# GET /api/sms/{id} — 获取单条短信
# ------------------------------------------------------------------
@router.get("/{sms_id}")
async def get_sms(sms_id: int):
    db = await get_db()
    cursor = await db.execute(
        """SELECT s.*, d.imei, d.name as device_name, d.phone_number as device_phone
           FROM sms_messages s
           LEFT JOIN devices d ON s.device_id = d.id
           WHERE s.id = ?""",
        (sms_id,),
    )
    row = await cursor.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="短信不存在")
    return dict(row)


# ------------------------------------------------------------------
# POST /api/sms/send — 发送短信
# ------------------------------------------------------------------
@router.post("/send")
async def send_sms(body: SmsSend):
    dev = serial_manager.get_device_by_imei(body.imei)
    if not dev:
        raise HTTPException(status_code=400, detail="设备不在线")

    ok = serial_manager.send_sms(dev.port, body.to, body.content)
    if not ok:
        raise HTTPException(status_code=500, detail="发送失败")

    # 记录发送记录到数据库
    db = await get_db()
    device_cursor = await db.execute(
        "SELECT id FROM devices WHERE imei = ?", (body.imei,)
    )
    device_row = await device_cursor.fetchone()
    if device_row:
        await db.execute(
            """INSERT INTO sms_messages (device_id, direction, phone, content, status, sms_time)
               VALUES (?, 'outgoing', ?, ?, 'sent', datetime('now', 'localtime'))""",
            (device_row["id"], body.to, body.content),
        )
        await db.commit()

    return {"ok": True, "message": "短信已发送"}


# ------------------------------------------------------------------
# DELETE /api/sms/{id} — 删除短信
# ------------------------------------------------------------------
@router.delete("/{sms_id}")
async def delete_sms(sms_id: int):
    db = await get_db()
    await db.execute("DELETE FROM sms_messages WHERE id = ?", (sms_id,))
    await db.commit()
    return {"ok": True}
