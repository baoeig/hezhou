# ModemHub 📡

**ModemHub** 是一个开源的轻量级蜂窝模组（4G/5G/Cat.1/NB-IoT）多设备统一管理平台，专门设计运行于 Armbian/Linux 开发板（如 Orange Pi, Raspberry Pi 等）。

通过 Web 界面统一监控和管理多台连接到服务器的蜂窝模组，支持短信收发、来电监控、SIM 卡状态诊断、系统硬件资源监控及第三方机器人 Webhook 转发。

---

## 🌟 核心功能

- **📡 多模组自动管理**：后台异步自动扫描与热插拔识别 USB 串口设备（`/dev/ttyUSB*`, `/dev/ttyACM*`），多设备独立线程并发处理。
- **💬 短信收发与检索**：支持查看接收历史、按号码/内容/设备检索筛选、分页展示，并可指定任意在线模组进行短信发送。
- **📞 VoLTE 来电日志**：实时捕获 VoLTE 来电事件，支持拨号与挂断控制。
- **💳 SIM 卡诊断**：实时读取 CSQ 信号强度、ICCID、IMSI、运营商名称等状态。
- **🖥️ 服务器监控**：集成 CPU、内存、磁盘、温度及网络流量动态仪表盘。
- **⚡ 实时推送**：基于 WebSocket 协议，新短信、来电及设备上下线瞬间推送至前端页面。
- **🤖 机器人转发**：整合企业微信 Webhook 消息转发能力。

---

## 🏗️ 架构设计

```text
┌────────────────────────────────────────────────────────┐
│               ModemHub Web Dashboard                   │
└──────────────────────────┬─────────────────────────────┘
                           │ HTTP / WebSocket
┌──────────────────────────┴─────────────────────────────┐
│                 Armbian Server (Python)                │
│  ┌───────────────────┐  ┌───────────────────────────┐  │
│  │   FastAPI Engine  │  │  Serial Thread Manager    │  │
│  └─────────┬─────────┘  └─────────────┬─────────────┘  │
│            │                          │                │
│            └────────────┬─────────────┘                │
│                         ▼                              │
│                SQLite (modemhub.db)                    │
└─────────────────────────┬──────────────────────────────┘
                          │ /dev/ttyUSB*
        ┌─────────────────┼─────────────────┐
        ▼                 ▼                 ▼
 ┌─────────────┐   ┌─────────────┐   ┌─────────────┐
 │ Air780EPV   │   │ Quectel     │   │ SIMCom /    │
 │ (LuatOS)    │   │ (AT Command)│   │ ESP32       │
 └─────────────┘   └─────────────┘   └─────────────┘
```

---

## 🚀 快速开始

### 1. 克隆代码
```bash
git clone https://github.com/baoeig/ModemHub.git /opt/modemhub
cd /opt/modemhub
```

### 2. 环境搭建与依赖安装
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

### 3. 本地运行测试
```bash
python app.py
```
访问 `http://<服务器IP>:8000`

---

## ⚙️ 部署为 Systemd 系统服务

```bash
# 复制服务配置文件
sudo cp modemhub.service /etc/systemd/system/

# 重载并启动服务
sudo systemctl daemon-reload
sudo systemctl enable modemhub
sudo systemctl start modemhub

# 查看状态
sudo systemctl status modemhub
```

---

## 📄 开源许可

[MIT License](LICENSE)
