# -*- coding: utf-8 -*-
"""
合宙 Air780EPV 多设备管理后台
FastAPI 应用入口
"""
import json
import logging
import urllib.request
from contextlib import asynccontextmanager
from datetime import datetime

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

import config
from database import init_db, get_db, close_db
from serial_manager import serial_manager
from routers import devices, sms, calls, system, ws, notifications
from routers.ws import ws_manager
from phone_utils import normalize_phone_number
import notifier

# 日志配置
logging.basicConfig(
    level=getattr(logging, config.LOG_LEVEL),
    format="[%(asctime)s.%(msecs)03d] [%(levelname)s] [%(name)s] %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("app")


# ------------------------------------------------------------------
# 事件处理器 — 串口管理器的事件回调
# ------------------------------------------------------------------
async def handle_device_event(event_type: str, data: dict):
    """
    处理来自 Air780EPV 设备的所有事件
    写入数据库 + 通过 WebSocket 广播
    """
    db = await get_db()

    if event_type == "sms":
        # 收到新短信
        imei = data.get("_imei", "")
        sender = data.get("sender", "")
        receiver = normalize_phone_number(data.get("receiver", ""))
        content = data.get("content", "")
        sms_time = data.get("time", datetime.now().isoformat())

        # 查找设备 ID 与手机号
        cursor = await db.execute(
            "SELECT id, phone_number, name FROM devices WHERE imei = ?", (imei,)
        )
        row = await cursor.fetchone()
        device_id = row["id"] if row else None
        device_phone = row["phone_number"] if (row and row["phone_number"]) else receiver
        device_name = row["name"] if row else ""

        # 如果上报了本机号码且数据库中为空，则自动更新数据库中的手机号
        if receiver and row and not row["phone_number"]:
            await db.execute(
                "UPDATE devices SET phone_number = ? WHERE id = ?", (receiver, device_id)
            )
            await db.commit()

        if device_id:
            await db.execute(
                """INSERT INTO sms_messages
                   (device_id, direction, phone, content, status, sms_time)
                   VALUES (?, 'incoming', ?, ?, 'received', ?)""",
                (device_id, sender, content, sms_time),
            )
            await db.commit()

        # 企业微信转发
        if config.WECHAT_ENABLED:
            await _forward_to_wechat(sender, content, sms_time, device_phone=device_phone, device_name=device_name, imei=imei)

        # 获取短信 ID
        sms_cursor = await db.execute("SELECT last_insert_rowid() as id")
        sms_row = await sms_cursor.fetchone()

        await ws_manager.broadcast(
            "new_sms",
            {
                "id": sms_row["id"] if sms_row else None,
                "imei": imei,
                "sender": sender,
                "device_phone": device_phone,
                "device_name": device_name,
                "content": content,
                "time": sms_time,
            },
        )
        logger.info(
            "收到新短信 imei=%s device_phone=%s sender=%s content_chars=%s content_bytes=%s seq=%s",
            imei, device_phone, sender, len(content), len(content.encode("utf-8")), data.get("seq", ""),
        )

        # 多渠道通知中心转发
        await notifier.send_event_notification(
            "sms",
            title="📩 收到新短信",
            text_content=content,
            extra={
                "device_phone": device_phone,
                "device_name": device_name,
                "sender": sender,
                "time": sms_time,
                "imei": imei,
            },
        )

    elif event_type == "call_inc":
        # 来电
        imei = data.get("_imei", "")
        phone = data.get("number", "")

        cursor = await db.execute(
            "SELECT id, phone_number, name FROM devices WHERE imei = ?", (imei,)
        )
        row = await cursor.fetchone()
        device_phone = row["phone_number"] if row else ""
        device_name = row["name"] if row else ""

        if row:
            await db.execute(
                """INSERT INTO call_logs
                   (device_id, direction, phone, call_time)
                   VALUES (?, 'incoming', ?, datetime('now', 'localtime'))""",
                (row["id"], phone),
            )
            await db.commit()

        await ws_manager.broadcast(
            "incoming_call",
            {"imei": imei, "phone": phone},
        )
        logger.info(f"📞 来电 [{imei}] 来自 {phone}")

        # 多渠道通知中心转发
        await notifier.send_event_notification(
            "call",
            title="📞 收到 VoLTE 来电",
            text_content=f"来自号码: {phone}",
            extra={
                "device_phone": device_phone,
                "device_name": device_name,
                "phone": phone,
                "sender": phone,
                "time": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                "imei": imei,
            },
        )

    elif event_type == "device_identity":
        # 新设备身份上报 → 注册/更新数据库
        imei = data.get("imei", "")
        iccid = data.get("iccid", "")
        phone_number = normalize_phone_number(data.get("phone_number") or data.get("phone", ""))
        data["phone_number"] = phone_number
        firmware = data.get("firmware", "")
        port = data.get("_port", "")

        if imei:
            await db.execute(
                """INSERT INTO devices (imei, iccid, phone_number, firmware, serial_port, status, last_seen)
                   VALUES (?, ?, ?, ?, ?, 'online', datetime('now', 'localtime'))
                   ON CONFLICT(imei) DO UPDATE SET
                       iccid = excluded.iccid,
                       phone_number = CASE WHEN excluded.phone_number != '' THEN excluded.phone_number ELSE devices.phone_number END,
                       firmware = excluded.firmware,
                       serial_port = excluded.serial_port,
                       status = 'online',
                       last_seen = datetime('now', 'localtime')""",
                (imei, iccid, phone_number, firmware, port),
            )
            await db.commit()

        await ws_manager.broadcast("device_update", data)
        logger.info(f"🆔 设备注册 IMEI={imei}")

    elif event_type == "sim_info":
        imei = data.get("_imei", "")
        phone_number = normalize_phone_number(data.get("phone_number") or data.get("phone", ""))
        data["phone_number"] = phone_number
        if imei:
            await db.execute(
                """UPDATE devices SET
                       iccid = ?,
                       phone_number = CASE WHEN ? != '' THEN ? ELSE phone_number END,
                       imsi = ?, operator = ?, last_seen = datetime('now', 'localtime')
                   WHERE imei = ?""",
                (
                    data.get("iccid", ""),
                    phone_number,
                    phone_number,
                    data.get("imsi", ""),
                    data.get("operator", ""),
                    imei,
                ),
            )
            await db.commit()
        await ws_manager.broadcast("device_update", data)

    elif event_type == "data_ctrl":
        imei = data.get("_imei", "")
        data_enabled = 1 if data.get("data_enabled") else 0
        if imei:
            await db.execute(
                "UPDATE devices SET data_enabled = ? WHERE imei = ?",
                (data_enabled, imei),
            )
            await db.commit()
        await ws_manager.broadcast("device_update", data)

    elif event_type == "vowifi_ctrl":
        imei = data.get("_imei", "")
        vowifi_enabled = 1 if data.get("vowifi_enabled") else 0
        vowifi_status = data.get("vowifi_status", "disabled")
        if imei:
            await db.execute(
                "UPDATE devices SET vowifi_enabled = ?, vowifi_status = ? WHERE imei = ?",
                (vowifi_enabled, vowifi_status, imei),
            )
            await db.commit()
        await ws_manager.broadcast("device_update", data)

    elif event_type in ("device_online", "device_offline"):
        imei = data.get("imei", "")
        port = data.get("port", "")
        new_status = "online" if event_type == "device_online" else "offline"
        if imei:
            await db.execute(
                "UPDATE devices SET status = ?, last_seen = datetime('now', 'localtime') WHERE imei = ?",
                (new_status, imei),
            )
            await db.commit()
        await ws_manager.broadcast(event_type, data)
        logger.info(
            f"{'🟢' if new_status == 'online' else '🔴'} 设备 {imei or port} {new_status}"
        )
        await notifier.send_event_notification(
            "online" if event_type == "device_online" else "offline",
            title=f"{'🟢 设备已上线' if event_type == 'device_online' else '🔴 设备已掉线'}",
            text_content=f"设备 IMEI: {imei or '-'}, 串口: {port or '-'}",
            extra={"imei": imei, "port": port, "time": datetime.now().strftime("%Y-%m-%d %H:%M:%S")},
        )

    elif event_type == "status":
        imei = data.get("_imei", "")
        if imei:
            await db.execute(
                "UPDATE devices SET csq = ?, last_seen = datetime('now', 'localtime') WHERE imei = ?",
                (data.get("csq", 0), imei),
            )
            await db.commit()
        await ws_manager.broadcast("device_update", data)

    elif event_type == "sms_sent":
        await ws_manager.broadcast("sms_sent", data)

    elif event_type == "sms_diag":
        logger.info(
            "短信阶段诊断 port=%s imei=%s phase=%s seq=%s sender=%s to=%s "
            "content_bytes=%s module_uptime_ms=%s lua_mem_kb=%s",
            data.get("_port", ""), data.get("_imei", ""), data.get("phase", ""),
            data.get("seq", ""), data.get("sender", ""), data.get("to", ""),
            data.get("content_bytes", ""), data.get("uptime_ms", ""), data.get("lua_mem_kb", ""),
        )

    elif event_type == "system_boot":
        logger.warning(
            "模组启动事件 port=%s imei=%s firmware=%s power_on_reason=%s "
            "reset_reason=%s module_uptime_ms=%s lua_mem_kb=%s",
            data.get("_port", ""), data.get("_imei", ""), data.get("firmware", ""),
            data.get("power_on_reason", "unknown"), data.get("reset_reason", "unknown"),
            data.get("uptime_ms", "unknown"), data.get("lua_mem_kb", "unknown"),
        )
        await ws_manager.broadcast("system_boot", data)

    elif event_type in ("sms_error", "fatal_error"):
        logger.error(
            "模组错误 event=%s port=%s imei=%s phase=%s seq=%s reason=%s uptime_ms=%s",
            event_type, data.get("_port", ""), data.get("_imei", ""), data.get("phase", ""),
            data.get("seq", ""), data.get("reason") or data.get("message", ""),
            data.get("uptime_ms", ""),
        )
        await ws_manager.broadcast(event_type, data)

    else:
        # 其他事件直接广播
        await ws_manager.broadcast(event_type, data)


async def _forward_to_wechat(sender: str, content: str, msg_time: str, device_phone: str = "", device_name: str = "", imei: str = ""):
    """转发短信到企业微信 (包含本机卡号)"""
    if "YOUR_KEY" in config.WECHAT_WEBHOOK_URL:
        return

    receiver_info = device_phone or device_name or imei or "未知"
    markdown_text = (
        f"### 📩 收到新短信\n"
        f"> **本机号码**: `{receiver_info}`\n"
        f"> **发件人**: `{sender}`\n"
        f"> **接收时间**: `{msg_time}`\n"
        f"> **短信内容**:\n"
        f'> <font color="comment">{content}</font>'
    )
    payload = {"msgtype": "markdown", "markdown": {"content": markdown_text}}

    try:
        data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            config.WECHAT_WEBHOOK_URL,
            data=data,
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            logger.info(f"✅ 短信已转发到企业微信 [{sender}]")
    except Exception as e:
        logger.error(f"❌ 企业微信转发失败: {e}")


# ------------------------------------------------------------------
# FastAPI 生命周期
# ------------------------------------------------------------------
@asynccontextmanager
async def lifespan(app: FastAPI):
    # 启动
    logger.info("=" * 50)
    logger.info("ModemHub 多设备管理后台启动中...")
    logger.info("=" * 50)
    await init_db()
    serial_manager.set_event_callback(handle_device_event)
    await serial_manager.start()
    logger.info(f"🌐 管理后台: http://{config.HOST}:{config.PORT}")
    yield
    # 关闭
    await serial_manager.stop()
    await close_db()
    logger.info("ModemHub 已关闭")


# ------------------------------------------------------------------
# FastAPI 应用
# ------------------------------------------------------------------
app = FastAPI(
    title="ModemHub 多设备管理后台",
    version="1.0.0",
    lifespan=lifespan,
)

# 注册路由
app.include_router(devices.router)
app.include_router(sms.router)
app.include_router(calls.router)
app.include_router(notifications.router)
app.include_router(system.router)
app.include_router(ws.router)

# 静态文件 (前端 Dashboard)
app.mount("/", StaticFiles(directory="static", html=True), name="static")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "app:app",
        host=config.HOST,
        port=config.PORT,
        reload=config.DEBUG,
        log_level=config.LOG_LEVEL.lower(),
    )
