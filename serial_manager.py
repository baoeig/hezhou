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
import os
import threading
import time
from datetime import datetime

import serial

import config
from phone_utils import normalize_phone_number

logger = logging.getLogger("serial_manager")


def _read_text(path: str, default: str = "unknown") -> str:
    try:
        with open(path, "r", encoding="utf-8") as file:
            return file.read().strip() or default
    except OSError:
        return default


def _host_context() -> dict:
    """返回可用于区分主机重启与模组重启的 Linux 启动信息。"""
    uptime_text = _read_text("/proc/uptime", "0")
    try:
        uptime_seconds = int(float(uptime_text.split()[0]))
    except (ValueError, IndexError):
        uptime_seconds = -1
    return {
        "boot_id": _read_text("/proc/sys/kernel/random/boot_id"),
        "uptime_seconds": uptime_seconds,
    }


def _port_metadata(port: str) -> dict:
    """读取 tty 对应的 USB 标识，便于确认是否发生了重新枚举。"""
    tty_name = os.path.basename(port)
    device_path = os.path.realpath(f"/sys/class/tty/{tty_name}/device")
    metadata = {"tty": tty_name, "sysfs": device_path}
    current = device_path
    while current and current != os.path.dirname(current):
        for key, filename in (
            ("usb_vendor", "idVendor"),
            ("usb_product_id", "idProduct"),
            ("usb_serial", "serial"),
            ("usb_manufacturer", "manufacturer"),
            ("usb_product", "product"),
        ):
            if key not in metadata:
                value = _read_text(os.path.join(current, filename), "")
                if value:
                    metadata[key] = value
        if "usb_vendor" in metadata and "usb_product_id" in metadata:
            break
        current = os.path.dirname(current)
    return metadata


def _safe_command_summary(data: str) -> str:
    """记录命令但隐藏短信正文及 Wi-Fi 密码。"""
    if data.startswith("SMS_SEND:"):
        try:
            payload = json.loads(data[9:])
            content = str(payload.get("content", ""))
            return (
                f"SMS_SEND to={payload.get('to', '')} "
                f"content_chars={len(content)} content_bytes={len(content.encode('utf-8'))}"
            )
        except (json.JSONDecodeError, TypeError):
            return "SMS_SEND invalid_payload"
    if data.startswith("VOWIFI_CTRL:"):
        return "VOWIFI_CTRL payload_redacted"
    return data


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
        self.connected_at: datetime | None = None
        self.connected_monotonic: float = 0.0
        self.last_rx_at: datetime | None = None
        self.last_tx_at: datetime | None = None
        self.last_event: str = ""
        self.rx_lines: int = 0
        self.tx_lines: int = 0
        self.disconnect_reason: str = ""
        self.port_metadata: dict = {}
        self.protocol_verified: bool = False
        self.online_notified: bool = False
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
        self._stopping = False
        self._port_failures: dict[str, int] = {}
        self._port_retry_after: dict[str, float] = {}

    def set_event_callback(self, callback):
        """设置事件回调 (由 app.py 注册)"""
        self._event_callback = callback

    async def start(self):
        """启动串口管理器"""
        self._stopping = False
        self._loop = asyncio.get_event_loop()
        self._scan_task = asyncio.create_task(self._scan_loop())
        host = _host_context()
        logger.info(
            "串口管理器已启动 pid=%s host_boot_id=%s host_uptime=%ss patterns=%s raw_trace=%s",
            os.getpid(), host["boot_id"], host["uptime_seconds"],
            config.SERIAL_PATTERNS, config.SERIAL_TRACE_RAW,
        )

    async def stop(self):
        """停止串口管理器"""
        self._stopping = True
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
            except Exception:
                logger.exception("串口扫描异常")
            await asyncio.sleep(config.SERIAL_SCAN_INTERVAL)

    async def _scan_ports(self):
        """扫描所有匹配的串口"""
        found_ports = set()
        for pattern in config.SERIAL_PATTERNS:
            found_ports.update(glob.glob(pattern))

        # 发现新设备
        for port in found_ports:
            if port not in self.devices:
                retry_after = self._port_retry_after.get(port, 0)
                if retry_after > time.monotonic():
                    continue
                logger.info(f"发现候选串口: {port}")
                await self._connect_device(port)
            else:
                # 某些 USB/驱动错误不会让 /dev 节点消失，但读取线程已经退出。
                # 原实现会永久保留离线对象，后续无法自动重连。
                dev = self.devices[port]
                thread_stopped = dev._thread is not None and not dev._thread.is_alive()
                if dev.status == "offline" and thread_stopped:
                    retry_after = self._port_retry_after.get(port, 0)
                    if retry_after > time.monotonic():
                        continue
                    logger.warning(
                        "检测到残留串口节点，准备重连 port=%s imei=%s reason=%s last_event=%s",
                        port, dev.imei or "unknown", dev.disconnect_reason or "read_thread_stopped",
                        dev.last_event or "none",
                    )
                    self._disconnect_device(dev)
                    del self.devices[port]
                    await self._connect_device(port)

        # 检测已断开的设备
        for port in list(self.devices.keys()):
            if port not in found_ports:
                dev = self.devices[port]
                host = _host_context()
                age = int(time.monotonic() - dev.connected_monotonic) if dev.connected_monotonic else -1
                logger.warning(
                    "串口消失 port=%s imei=%s connection_age=%ss last_event=%s "
                    "rx_lines=%s tx_lines=%s last_rx=%s last_tx=%s host_boot_id=%s "
                    "host_uptime=%ss usb=%s",
                    port, dev.imei or "unknown", age, dev.last_event or "none",
                    dev.rx_lines, dev.tx_lines, dev.last_rx_at, dev.last_tx_at,
                    host["boot_id"], host["uptime_seconds"], dev.port_metadata,
                )
                dev.disconnect_reason = "port_disappeared"
                self._disconnect_device(dev)
                del self.devices[port]
                self._port_retry_after.pop(port, None)
                if dev.online_notified:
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
            dev.status = "connecting"
            dev.last_seen = datetime.now()
            dev.connected_at = dev.last_seen
            dev.connected_monotonic = time.monotonic()
            dev.port_metadata = _port_metadata(port)
            self.devices[port] = dev

            # 启动读取线程
            dev._running = True
            dev._thread = threading.Thread(
                target=self._read_thread, args=(dev,), daemon=True
            )
            dev._thread.start()

            # 复合 USB 的多个 ACM 接口都能打开，只有收到协议响应后才算在线。
            self._send_raw(dev, "PING")
            self._send_raw(dev, "IDENTITY")

            host = _host_context()
            logger.info(
                "已打开候选串口 port=%s，等待协议握手 host_boot_id=%s host_uptime=%ss usb=%s",
                port, host["boot_id"], host["uptime_seconds"], dev.port_metadata,
            )

        except serial.SerialException:
            logger.exception("无法连接串口 port=%s metadata=%s", port, _port_metadata(port))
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
                        dev.last_rx_at = dev.last_seen
                        dev.rx_lines += 1
                        if config.SERIAL_TRACE_RAW:
                            logger.debug("[%s] RX raw=%r", dev.port, line_str)
                        self._process_line(dev, line_str)
            except serial.SerialException as e:
                dev.disconnect_reason = f"serial_read_error:{e}"
                if dev.protocol_verified:
                    logger.exception("[%s] 已验证控制口读取异常", dev.port)
                else:
                    self._schedule_unverified_retry(dev)
                    logger.warning(
                        "[%s] 候选串口握手前读取失败，未发送离线通知 reason=%s",
                        dev.port, e,
                    )
                break
            except Exception:
                logger.exception("[%s] 串口数据处理异常", dev.port)

        dev.status = "offline"
        host = _host_context()
        age = int(time.monotonic() - dev.connected_monotonic) if dev.connected_monotonic else -1
        log_method = logger.warning if dev.protocol_verified else logger.info
        log_method(
            "读取线程退出 port=%s verified=%s imei=%s reason=%s connection_age=%ss "
            "last_event=%s rx_lines=%s tx_lines=%s host_boot_id=%s host_uptime=%ss",
            dev.port, dev.protocol_verified, dev.imei or "unknown",
            dev.disconnect_reason or "loop_stopped", age, dev.last_event or "none",
            dev.rx_lines, dev.tx_lines, host["boot_id"], host["uptime_seconds"],
        )
        # 通知主线程设备掉线
        if (
            dev.online_notified
            and not self._stopping
            and self._loop
            and self._event_callback
        ):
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

        if not isinstance(data, dict):
            logger.warning(
                "[%s] 忽略非对象JSON frame_type=%s frame_chars=%s",
                dev.port, type(data).__name__, len(line),
            )
            return

        event = data.get("event", "")
        previous_event = dev.last_event
        dev.last_event = event or "missing_event"
        data["_port"] = dev.port
        data["_imei"] = dev.imei

        if event in ("sms", "sms_diag", "sms_sent", "sms_error", "fatal_error"):
            logger.info(
                "[%s] 模组事件 event=%s imei=%s sender=%s to=%s phase=%s "
                "seq=%s content_bytes=%s uptime_ms=%s lua_mem_kb=%s status=%s reason=%s",
                dev.port, event, dev.imei or "unknown", data.get("sender", ""),
                data.get("to", ""), data.get("phase", ""), data.get("seq", ""),
                data.get("content_bytes", ""), data.get("uptime_ms", ""),
                data.get("lua_mem_kb", ""), data.get("status", ""), data.get("reason", ""),
            )

        # 更新设备信息
        if event == "device_identity":
            dev.imei = data.get("imei", dev.imei)
            dev.iccid = data.get("iccid", dev.iccid)
            reported_phone = data.get("phone_number") or data.get("phone", dev.phone_number)
            dev.phone_number = normalize_phone_number(reported_phone)
            data["phone_number"] = dev.phone_number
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
            reported_phone = data.get("phone_number") or data.get("phone", dev.phone_number)
            dev.phone_number = normalize_phone_number(reported_phone)
            data["phone_number"] = dev.phone_number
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
            host = _host_context()
            age = int(time.monotonic() - dev.connected_monotonic) if dev.connected_monotonic else -1
            logger.warning(
                "[%s] 检测到模组启动/重启 imei=%s connection_age=%ss previous_event=%s "
                "power_on_reason=%s reset_reason=%s module_uptime_ms=%s lua_mem_kb=%s "
                "host_boot_id=%s host_uptime=%ss",
                dev.port, dev.imei or "unknown", age, previous_event or "none",
                data.get("power_on_reason", "unknown"), data.get("reset_reason", "unknown"),
                data.get("uptime_ms", "unknown"), data.get("lua_mem_kb", "unknown"),
                host["boot_id"], host["uptime_seconds"],
            )

        if event and not dev.protocol_verified:
            self._mark_protocol_verified(dev, event)

        # 所有事件都通过回调传递给上层
        if self._loop and self._event_callback:
            asyncio.run_coroutine_threadsafe(
                self._fire_event(event, data), self._loop
            )

    def _mark_protocol_verified(self, dev: DeviceConnection, first_event: str):
        """收到带 event 的协议对象后，才把候选 ACM 口认定为真实控制口。"""
        dev.protocol_verified = True
        dev.status = "online"
        self._port_failures.pop(dev.port, None)
        self._port_retry_after.pop(dev.port, None)
        logger.info(
            "[%s] 协议握手成功 first_event=%s imei=%s firmware=%s",
            dev.port, first_event, dev.imei or "unknown", dev.firmware or "unknown",
        )
        if not dev.online_notified and self._loop and self._event_callback:
            dev.online_notified = True
            asyncio.run_coroutine_threadsafe(
                self._fire_event(
                    "device_online",
                    {"port": dev.port, "imei": dev.imei},
                ),
                self._loop,
            )

    def _schedule_unverified_retry(self, dev: DeviceConnection):
        """非协议复合串口退避重试，避免持续打开/关闭和上下线告警。"""
        failures = self._port_failures.get(dev.port, 0) + 1
        delay = min(300, 15 * (2 ** min(failures - 1, 4)))
        self._port_failures[dev.port] = failures
        self._port_retry_after[dev.port] = time.monotonic() + delay
        logger.info(
            "[%s] 候选串口未通过协议握手 failures=%s retry_after=%ss",
            dev.port, failures, delay,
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
                frame = (data + "\r\n").encode("utf-8")
                logger.info("[%s] TX %s bytes=%s", dev.port, _safe_command_summary(data), len(frame))
                dev.ser.write(frame)
                dev.ser.flush()
                dev.last_tx_at = datetime.now()
                dev.tx_lines += 1
                return True
        except Exception:
            logger.exception("[%s] 串口发送失败 command=%s", dev.port, _safe_command_summary(data))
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
        return [
            dev.to_dict()
            for dev in self.devices.values()
            if dev.protocol_verified
        ]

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
            except Exception:
                logger.exception("事件回调异常 event=%s data_keys=%s", event_type, sorted(data.keys()))


# 全局单例
serial_manager = SerialManager()
