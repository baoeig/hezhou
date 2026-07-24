# -*- coding: utf-8 -*-
"""
多设备串口管理器

核心职责:
- 自动扫描 /dev/ttyUSB* 和 /dev/ttyACM* 发现新设备
- 为每个设备创建独立的后台读取线程
- 解析设备上报的 JSON 事件 (短信、来电、状态)
- 提供向指定设备发送指令的接口
- 设备断开自动重连
"""
import asyncio
import glob
import json
import logging
import threading
import time
from datetime import datetime

import serial

import config

logger = logging.getLogger("serial_manager")


class DeviceConnection:
    """单个 Air780EPV 设备的串口连接"""

    def __init__(self, port: str):
        self.port = port
        self.ser: serial.Serial | None = None
        self.imei: str = ""
        self.iccid: str = ""
        self.phone_number: str = ""
        self.data_enabled: bool = True
        self.vowifi_enabled: bool = False
        self.vowifi_status: str = "disabled"
        self.csq: int = 0
        self.operator: str = ""
        self.firmware: str = ""
        self.status: str = "connecting"
        self.last_seen: datetime | None = None
        self._thread: threading.Thread | None = None
        self._running = False

    @property
    def device_id(self) -> str:
        """设备唯一标识: 优先使用 IMEI, 否则使用串口路径"""
        return self.imei or self.port

    def to_dict(self) -> dict:
        return {
            "port": self.port,
            "imei": self.imei,
            "iccid": self.iccid,
            "phone_number": self.phone_number,
            "data_enabled": self.data_enabled,
            "vowifi_enabled": self.vowifi_enabled,
            "vowifi_status": self.vowifi_status,
            "csq": self.csq,
            "operator": self.operator,
            "firmware": self.firmware,
            "status": self.status,
            "last_seen": self.last_seen.isoformat() if self.last_seen else None,
        }


class SerialManager:
    """管理所有已连接的 Air780EPV 设备"""

    def __init__(self):
        self.devices: dict[str, DeviceConnection] = {}  # port -> DeviceConnection
        self._scan_task: asyncio.Task | None = None
        self._event_callback = None  # 异步回调, 处理设备上报的事件
        self._loop: asyncio.AbstractEventLoop | None = None

    def set_event_callback(self, callback):
        """设置事件回调 (由 app.py 注册)"""
        self._event_callback = callback

    async def start(self):
        """启动串口管理器"""
        self._loop = asyncio.get_event_loop()
        self._scan_task = asyncio.create_task(self._scan_loop())
        logger.info("串口管理器已启动")

    async def stop(self):
        """停止串口管理器"""
        if self._scan_task:
            self._scan_task.cancel()
        for dev in list(self.devices.values()):
            self._disconnect_device(dev)
        logger.info("串口管理器已停止")

    # ------------------------------------------------------------------
    # 扫描循环
    # ------------------------------------------------------------------
    async def _scan_loop(self):
        """定期扫描串口, 发现新设备 / 检测掉线设备"""
        while True:
            try:
                await self._scan_ports()
            except Exception as e:
                logger.error(f"串口扫描异常: {e}")
            await asyncio.sleep(config.SERIAL_SCAN_INTERVAL)

    async def _scan_ports(self):
        """扫描所有匹配的串口"""
        found_ports = set()
        for pattern in config.SERIAL_PATTERNS:
            found_ports.update(glob.glob(pattern))

        # 发现新设备
        for port in found_ports:
            if port not in self.devices:
                logger.info(f"发现新串口: {port}")
                await self._connect_device(port)

        # 检测已断开的设备
        for port in list(self.devices.keys()):
            if port not in found_ports:
                logger.warning(f"串口消失: {port}")
                dev = self.devices[port]
                self._disconnect_device(dev)
                del self.devices[port]
                await self._fire_event(
                    "device_offline",
                    {"port": port, "imei": dev.imei},
                )

    # ------------------------------------------------------------------
    # 设备连接 / 断开
    # ------------------------------------------------------------------
    async def _connect_device(self, port: str):
        """连接到指定串口设备"""
        dev = DeviceConnection(port)
        try:
            dev.ser = serial.Serial(
                port,
                config.SERIAL_BAUDRATE,
                timeout=config.SERIAL_TIMEOUT,
            )
            dev.status = "online"
            dev.last_seen = datetime.now()
            self.devices[port] = dev

            # 发送 PING 验证设备
            self._send_raw(dev, "PING")
            # 请求设备身份信息
            self._send_raw(dev, "IDENTITY")

            # 启动读取线程
            dev._running = True
            dev._thread = threading.Thread(
                target=self._read_thread, args=(dev,), daemon=True
            )
            dev._thread.start()

            logger.info(f"✅ 已连接设备: {port}")
            await self._fire_event("device_online", {"port": port})

        except serial.SerialException as e:
            logger.error(f"无法连接 {port}: {e}")
            dev.status = "error"

    def _disconnect_device(self, dev: DeviceConnection):
        """断开设备连接"""
        dev._running = False
        dev.status = "offline"
        if dev.ser and dev.ser.is_open:
            try:
                dev.ser.close()
            except Exception:
                pass

    # ------------------------------------------------------------------
    # 读取线程 (每设备一个线程)
    # ------------------------------------------------------------------
    def _read_thread(self, dev: DeviceConnection):
        """后台线程: 持续从串口读取数据"""
        logger.info(f"[{dev.port}] 读取线程启动")
        while dev._running:
            try:
                if not dev.ser or not dev.ser.is_open:
                    break
                line = dev.ser.readline()
                if line:
                    line_str = line.decode("utf-8", errors="ignore").strip()
                    if line_str:
                        dev.last_seen = datetime.now()
                        self._process_line(dev, line_str)
            except serial.SerialException as e:
                logger.error(f"[{dev.port}] 串口读取异常: {e}")
                break
            except Exception as e:
                logger.error(f"[{dev.port}] 处理异常: {e}")

        dev.status = "offline"
        logger.warning(f"[{dev.port}] 读取线程退出")
        # 通知主线程设备掉线
        if self._loop and self._event_callback:
            asyncio.run_coroutine_threadsafe(
                self._fire_event(
                    "device_offline",
                    {"port": dev.port, "imei": dev.imei},
                ),
                self._loop,
            )

    def _process_line(self, dev: DeviceConnection, line: str):
        """解析设备上报的 JSON 数据"""
        try:
            data = json.loads(line)
        except json.JSONDecodeError:
            logger.debug(f"[{dev.port}] 非JSON日志: {line}")
            return

        event = data.get("event", "")
        data["_port"] = dev.port
        data["_imei"] = dev.imei

        # 更新设备信息
        if event == "device_identity":
            dev.imei = data.get("imei", dev.imei)
            dev.iccid = data.get("iccid", dev.iccid)
            dev.phone_number = data.get("phone_number") or data.get("phone", dev.phone_number)
            dev.firmware = data.get("firmware", dev.firmware)
            if "data_enabled" in data:
                dev.data_enabled = bool(data["data_enabled"])
            if "vowifi_enabled" in data:
                dev.vowifi_enabled = bool(data["vowifi_enabled"])
            if "vowifi_status" in data:
                dev.vowifi_status = str(data["vowifi_status"])
            logger.info(f"[{dev.port}] 设备身份: IMEI={dev.imei}")

        elif event == "pong":
            dev.status = "online"

        elif event == "status":
            dev.csq = data.get("csq", dev.csq)
            dev.imei = data.get("imei", dev.imei)
            if "data_enabled" in data:
                dev.data_enabled = bool(data["data_enabled"])
            if "vowifi_enabled" in data:
                dev.vowifi_enabled = bool(data["vowifi_enabled"])

        elif event == "sim_info":
            dev.iccid = data.get("iccid", dev.iccid)
            dev.phone_number = data.get("phone_number") or data.get("phone", dev.phone_number)
            dev.operator = data.get("operator", dev.operator)
            if "data_enabled" in data:
                dev.data_enabled = bool(data["data_enabled"])
            if "vowifi_enabled" in data:
                dev.vowifi_enabled = bool(data["vowifi_enabled"])

        elif event == "data_ctrl":
            if "data_enabled" in data:
                dev.data_enabled = bool(data["data_enabled"])
                logger.info(f"[{dev.port}] 蜂窝上网控制变更: data_enabled={dev.data_enabled}")

        elif event == "vowifi_ctrl":
            if "vowifi_enabled" in data:
                dev.vowifi_enabled = bool(data["vowifi_enabled"])
            if "vowifi_status" in data:
                dev.vowifi_status = str(data["vowifi_status"])
            logger.info(f"[{dev.port}] VoWiFi状态控制变更: enabled={dev.vowifi_enabled}, status={dev.vowifi_status}")

        elif event == "net_ready":
            dev.csq = data.get("csq", dev.csq)

        elif event == "system_boot":
            dev.status = "online"
            logger.info(f"[{dev.port}] 模组已重启")

        # 所有事件都通过回调传递给上层
        if self._loop and self._event_callback:
            asyncio.run_coroutine_threadsafe(
                self._fire_event(event, data), self._loop
            )

    # ------------------------------------------------------------------
    # 发送指令
    # ------------------------------------------------------------------
    def send_command(self, port: str, command: str) -> bool:
        """向指定设备发送指令"""
        dev = self.devices.get(port)
        if not dev or dev.status != "online":
            return False
        return self._send_raw(dev, command)

    def send_command_by_imei(self, imei: str, command: str) -> bool:
        """通过 IMEI 向设备发送指令"""
        for dev in self.devices.values():
            if dev.imei == imei:
                return self._send_raw(dev, command)
        return False

    def _send_raw(self, dev: DeviceConnection, data: str) -> bool:
        """向设备串口写入原始数据"""
        try:
            if dev.ser and dev.ser.is_open:
                dev.ser.write((data + "\r\n").encode("utf-8"))
                return True
        except Exception as e:
            logger.error(f"[{dev.port}] 发送失败: {e}")
        return False

    def send_sms(self, port: str, to: str, content: str) -> bool:
        """通过指定设备发送短信"""
        payload = json.dumps({"to": to, "content": content}, ensure_ascii=False)
        return self.send_command(port, f"SMS_SEND:{payload}")

    def toggle_data(self, port: str, enable: bool) -> bool:
        """控制设备上网功能 (移动数据开关)"""
        payload = json.dumps({"enable": enable}, ensure_ascii=False)
        return self.send_command(port, f"DATA_CTRL:{payload}")

    def toggle_vowifi(self, port: str, enable: bool, ssid: str = "", password: str = "") -> bool:
        """控制设备 VoWiFi 功能 (Voice over WiFi)"""
        payload = json.dumps({"enable": enable, "ssid": ssid, "password": password}, ensure_ascii=False)
        return self.send_command(port, f"VOWIFI_CTRL:{payload}")

    def request_status(self, port: str) -> bool:
        """请求设备状态"""
        return self.send_command(port, "STATUS")

    def request_sim_info(self, port: str) -> bool:
        """请求 SIM 卡信息"""
        return self.send_command(port, "SIM_INFO")

    # ------------------------------------------------------------------
    # 设备查询
    # ------------------------------------------------------------------
    def get_all_devices(self) -> list[dict]:
        """获取所有设备信息"""
        return [dev.to_dict() for dev in self.devices.values()]

    def get_device(self, port: str) -> dict | None:
        """获取指定设备信息"""
        dev = self.devices.get(port)
        return dev.to_dict() if dev else None

    def get_device_by_imei(self, imei: str) -> DeviceConnection | None:
        """通过 IMEI 查找设备"""
        for dev in self.devices.values():
            if dev.imei == imei:
                return dev
        return None

    # ------------------------------------------------------------------
    # 事件分发
    # ------------------------------------------------------------------
    async def _fire_event(self, event_type: str, data: dict):
        """触发事件回调"""
        if self._event_callback:
            try:
                await self._event_callback(event_type, data)
            except Exception as e:
                logger.error(f"事件回调异常 [{event_type}]: {e}")


# 全局单例
serial_manager = SerialManager()
