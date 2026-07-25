# -*- coding: utf-8 -*-
"""
设备管理 API
"""
from datetime import datetime
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from database import get_db
from phone_utils import normalize_phone_number
from serial_manager import serial_manager

router = APIRouter(prefix="/api/devices", tags=["devices"])


class DeviceUpdate(BaseModel):
    name: str = ""
    phone_number: str = ""
    data_enabled: bool | None = None
    vowifi_enabled: bool | None = None


class DeviceCommand(BaseModel):
    command: str


class DataCtrlReq(BaseModel):
    enable: bool


class VoWiFiCtrlReq(BaseModel):
    enable: bool
    ssid: str = ""
    password: str = ""


# ------------------------------------------------------------------
# GET /api/devices — 获取所有设备
# ------------------------------------------------------------------
@router.get("")
async def list_devices():
    db = await get_db()
    # 从数据库获取已注册设备
    cursor = await db.execute(
        "SELECT * FROM devices ORDER BY last_seen DESC"
    )
    rows = await cursor.fetchall()
    db_devices = {row["imei"]: dict(row) for row in rows}

    # 合并实时串口状态
    live = serial_manager.get_all_devices()
    for ld in live:
        imei = ld.get("imei", "")
        if imei and imei in db_devices:
            db_devices[imei]["status"] = ld["status"]
            db_devices[imei]["csq"] = ld["csq"]
            db_devices[imei]["serial_port"] = ld["port"]
            db_devices[imei]["last_seen"] = ld["last_seen"]
            db_devices[imei]["data_enabled"] = ld.get("data_enabled", db_devices[imei].get("data_enabled", 1))
            db_devices[imei]["vowifi_enabled"] = ld.get("vowifi_enabled", db_devices[imei].get("vowifi_enabled", 0))
            db_devices[imei]["vowifi_status"] = ld.get("vowifi_status", db_devices[imei].get("vowifi_status", "disabled"))
            if ld.get("phone_number") and not db_devices[imei].get("phone_number"):
                db_devices[imei]["phone_number"] = ld["phone_number"]
        elif imei:
            # 新设备, 尚未写入数据库
            db_devices[imei] = {
                "id": None,
                "imei": imei,
                "name": "",
                "phone_number": ld.get("phone_number", ""),
                "data_enabled": ld.get("data_enabled", True),
                "vowifi_enabled": ld.get("vowifi_enabled", False),
                "vowifi_status": ld.get("vowifi_status", "disabled"),
                "serial_port": ld["port"],
                "status": ld["status"],
                "csq": ld["csq"],
                "iccid": ld.get("iccid", ""),
                "imsi": "",
                "operator": ld.get("operator", ""),
                "firmware": ld.get("firmware", ""),
                "last_seen": ld["last_seen"],
                "created_at": None,
            }

    return {"devices": list(db_devices.values()), "total": len(db_devices)}


# ------------------------------------------------------------------
# GET /api/devices/{imei} — 获取单个设备详情
# ------------------------------------------------------------------
@router.get("/{imei}")
async def get_device(imei: str):
    db = await get_db()
    cursor = await db.execute("SELECT * FROM devices WHERE imei = ?", (imei,))
    row = await cursor.fetchone()

    # 实时信息
    live = serial_manager.get_device_by_imei(imei)
    if row:
        device = dict(row)
        if live:
            device["status"] = live.status
            device["csq"] = live.csq
            device["serial_port"] = live.port
            device["data_enabled"] = live.data_enabled
            device["vowifi_enabled"] = live.vowifi_enabled
            device["vowifi_status"] = live.vowifi_status
            if live.phone_number and not device.get("phone_number"):
                device["phone_number"] = live.phone_number
    elif live:
        device = live.to_dict()
        device["id"] = None
        device["name"] = ""
    else:
        raise HTTPException(status_code=404, detail="设备不存在")

    # 统计该设备的短信和来电数量
    sms_cursor = await db.execute(
        "SELECT COUNT(*) as cnt FROM sms_messages WHERE device_id = (SELECT id FROM devices WHERE imei = ?)",
        (imei,),
    )
    sms_row = await sms_cursor.fetchone()

    call_cursor = await db.execute(
        "SELECT COUNT(*) as cnt FROM call_logs WHERE device_id = (SELECT id FROM devices WHERE imei = ?)",
        (imei,),
    )
    call_row = await call_cursor.fetchone()

    device["sms_count"] = sms_row["cnt"] if sms_row else 0
    device["call_count"] = call_row["cnt"] if call_row else 0

    return device


# ------------------------------------------------------------------
# PUT /api/devices/{imei} — 更新设备信息
# ------------------------------------------------------------------
@router.put("/{imei}")
async def update_device(imei: str, body: DeviceUpdate):
    db = await get_db()
    await db.execute(
        "UPDATE devices SET name = ?, phone_number = ? WHERE imei = ?",
        (body.name, normalize_phone_number(body.phone_number), imei),
    )
    await db.commit()
    return {"ok": True}


# ------------------------------------------------------------------
# POST /api/devices/{imei}/data_ctrl — 控制蜂窝上网功能
# ------------------------------------------------------------------
@router.post("/{imei}/data_ctrl")
async def control_data(imei: str, body: DataCtrlReq):
    db = await get_db()
    dev = serial_manager.get_device_by_imei(imei)
    if dev:
        serial_manager.toggle_data(dev.port, body.enable)
    await db.execute(
        "UPDATE devices SET data_enabled = ? WHERE imei = ?",
        (1 if body.enable else 0, imei),
    )
    await db.commit()
    return {"ok": True, "data_enabled": body.enable}


# ------------------------------------------------------------------
# POST /api/devices/{imei}/vowifi_ctrl — 控制 VoWiFi 功能
# ------------------------------------------------------------------
@router.post("/{imei}/vowifi_ctrl")
async def control_vowifi(imei: str, body: VoWiFiCtrlReq):
    db = await get_db()
    dev = serial_manager.get_device_by_imei(imei)
    if dev:
        serial_manager.toggle_vowifi(dev.port, body.enable, body.ssid, body.password)
    v_status = "registered" if body.enable else "disabled"
    await db.execute(
        "UPDATE devices SET vowifi_enabled = ?, vowifi_status = ? WHERE imei = ?",
        (1 if body.enable else 0, v_status, imei),
    )
    await db.commit()
    return {"ok": True, "vowifi_enabled": body.enable, "vowifi_status": v_status}


# ------------------------------------------------------------------
# POST /api/devices/{imei}/command — 向设备发送指令
# ------------------------------------------------------------------
@router.post("/{imei}/command")
async def send_device_command(imei: str, body: DeviceCommand):
    ok = serial_manager.send_command_by_imei(imei, body.command)
    if not ok:
        raise HTTPException(status_code=400, detail="设备离线或不存在")
    return {"ok": True, "command": body.command}


# ------------------------------------------------------------------
# POST /api/devices/{imei}/refresh — 刷新设备状态
# ------------------------------------------------------------------
@router.post("/{imei}/refresh")
async def refresh_device(imei: str):
    dev = serial_manager.get_device_by_imei(imei)
    if not dev:
        raise HTTPException(status_code=404, detail="设备不存在")
    serial_manager.send_command(dev.port, "STATUS")
    serial_manager.send_command(dev.port, "SIM_INFO")
    return {"ok": True, "message": "已请求刷新"}


# ------------------------------------------------------------------
# DELETE /api/devices/{imei} — 移除设备记录
# ------------------------------------------------------------------
@router.delete("/{imei}")
async def delete_device(imei: str):
    db = await get_db()
    await db.execute("DELETE FROM devices WHERE imei = ?", (imei,))
    await db.commit()
    return {"ok": True}
