# -*- coding: utf-8 -*-
"""
全局配置
"""
import os

# 项目根目录
BASE_DIR = os.path.dirname(os.path.abspath(__file__))

# 数据库
DATABASE_PATH = os.path.join(BASE_DIR, "data", "modemhub.db")

# 串口扫描
SERIAL_SCAN_INTERVAL = 3          # 串口扫描间隔 (秒)
SERIAL_BAUDRATE = 115200
SERIAL_TIMEOUT = 2                # 串口读取超时 (秒)
SERIAL_PATTERNS = ["/dev/ttyUSB*", "/dev/ttyACM*"]
# 原始串口帧可能包含短信正文，默认关闭。仅在受控环境临时开启。
SERIAL_TRACE_RAW = os.environ.get("SERIAL_TRACE_RAW", "false").lower() == "true"

# Web 服务
HOST = "0.0.0.0"
PORT = 8000
DEBUG = os.environ.get("DEBUG", "false").lower() == "true"

# 企业微信 Webhook (保留现有转发能力)
WECHAT_WEBHOOK_URL = os.environ.get(
    "WECHAT_WEBHOOK_URL",
    "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=YOUR_KEY"
)
WECHAT_ENABLED = os.environ.get("WECHAT_ENABLED", "false").lower() == "true"

# 系统监控刷新间隔 (秒)
SYSTEM_MONITOR_INTERVAL = 5

# 日志
LOG_LEVEL = os.environ.get("LOG_LEVEL", "INFO")
