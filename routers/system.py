# -*- coding: utf-8 -*-
"""
系统监控 API
"""
import platform
import time
from datetime import datetime

import psutil
from fastapi import APIRouter

router = APIRouter(prefix="/api/system", tags=["system"])

_start_time = time.time()


# ------------------------------------------------------------------
# GET /api/system/status — 服务器状态
# ------------------------------------------------------------------
@router.get("/status")
async def system_status():
    cpu_percent = psutil.cpu_percent(interval=0.5)
    mem = psutil.virtual_memory()
    disk = psutil.disk_usage("/")

    # 网络 IO
    net = psutil.net_io_counters()

    # 运行时间
    uptime_sec = time.time() - _start_time
    days = int(uptime_sec // 86400)
    hours = int((uptime_sec % 86400) // 3600)
    minutes = int((uptime_sec % 3600) // 60)

    # 系统温度 (ARM 设备通常可获取)
    temperature = None
    try:
        temps = psutil.sensors_temperatures()
        if temps:
            for name, entries in temps.items():
                if entries:
                    temperature = entries[0].current
                    break
    except Exception:
        pass

    return {
        "cpu": {
            "percent": cpu_percent,
            "count": psutil.cpu_count(),
            "freq": psutil.cpu_freq()._asdict() if psutil.cpu_freq() else None,
        },
        "memory": {
            "total": mem.total,
            "used": mem.used,
            "available": mem.available,
            "percent": mem.percent,
        },
        "disk": {
            "total": disk.total,
            "used": disk.used,
            "free": disk.free,
            "percent": disk.percent,
        },
        "network": {
            "bytes_sent": net.bytes_sent,
            "bytes_recv": net.bytes_recv,
            "packets_sent": net.packets_sent,
            "packets_recv": net.packets_recv,
        },
        "temperature": temperature,
        "uptime": f"{days}d {hours}h {minutes}m",
        "uptime_seconds": int(uptime_sec),
        "platform": {
            "system": platform.system(),
            "machine": platform.machine(),
            "node": platform.node(),
            "python": platform.python_version(),
        },
        "time": datetime.now().isoformat(),
    }


# ------------------------------------------------------------------
# GET /api/system/processes — 进程列表 (top 10 内存占用)
# ------------------------------------------------------------------
@router.get("/processes")
async def top_processes():
    procs = []
    for p in psutil.process_iter(["pid", "name", "cpu_percent", "memory_percent"]):
        try:
            info = p.info
            procs.append(info)
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            pass
    procs.sort(key=lambda x: x.get("memory_percent", 0) or 0, reverse=True)
    return {"processes": procs[:10]}


# ------------------------------------------------------------------
# GET /api/system/network — 网络接口详情
# ------------------------------------------------------------------
@router.get("/network")
async def network_interfaces():
    addrs = psutil.net_if_addrs()
    stats = psutil.net_if_stats()
    result = {}
    for iface, addr_list in addrs.items():
        result[iface] = {
            "addresses": [
                {"family": str(a.family), "address": a.address, "netmask": a.netmask}
                for a in addr_list
            ],
            "is_up": stats[iface].isup if iface in stats else False,
            "speed": stats[iface].speed if iface in stats else 0,
        }
    return result
