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

## 🔍 短信收发时重启的排查方法

先确认重启对象是 **Armbian 主机**、**ModemHub 服务**，还是 **Air780EPV 模组**：

如果 `journalctl -b -1` 提示没有上一次启动日志，先启用持久化 journal，再复现问题：

```bash
sudo mkdir -p /var/log/journal
sudo systemd-tmpfiles --create --prefix /var/log/journal
sudo systemctl restart systemd-journald
journalctl --flush
```

```bash
# 主机是否刚重启；如果 uptime 很小且 boot_id 变化，是 Armbian 重启
uptime
cat /proc/sys/kernel/random/boot_id
last -x | head -20

# 服务是否被 systemd 拉起过
systemctl show modemhub -p NRestarts -p ExecMainStartTimestamp -p ExecMainStatus
journalctl -u modemhub -b -o short-precise

# USB 掉线、供电、看门狗、温度和内存线索
journalctl -k -b -o short-precise | grep -Ei \
  'under.?voltage|brownout|voltage|watchdog|thermal|oom|usb.*disconnect|reset.*(usb|xhci)|tty(USB|ACM)'

# 如果整机已经重启，重点看上一次启动末尾
journalctl -k -b -1 -e
journalctl -u modemhub -b -1 -e
```

一键采集完整诊断包：

```bash
cd /opt/modemhub
sudo sh scripts/collect_diagnostics.sh
```

脚本会在 `/tmp/modemhub-diagnostics-*.tar.gz` 生成诊断包。日志可能包含 IMEI、ICCID、手机号以及旧版本曾记录的短信片段，请勿公开上传。

判断方式：

- `host_boot_id` 不变，但出现 `串口消失`、USB disconnect，随后端口重新出现：模组掉电、USB 线/接口或 USB 供电问题。
- `host_boot_id` 不变，端口没消失，却出现新的 `system_boot`：模组自身复位、底包异常或模组侧供电瞬降。
- `host_boot_id` 变化，上一启动末尾没有正常 shutdown：Armbian 整机掉电、欠压、看门狗或内核崩溃。
- `NRestarts` 增加，但主机和模组 uptime 连续：Python 服务异常退出，查看同一时刻的 traceback。
- 最后一条阶段是 `tx_submit_enter`，没有 `tx_submit_done`，紧接着模组启动：重点检查发射瞬间供电和 `sms.send()` 所在底包。
- 最后一条阶段是 `rx_callback_enter`，没有 `rx_callback_done`：重点检查短信回调、短信编码/长度和底包。

硬件上最常见的是蜂窝发射瞬间电流导致压降。不要只依赖 Armbian 板载 USB 给模组供电；优先使用足额、低纹波的独立 5V 电源或有源 USB Hub，共地，缩短并加粗供电线，并在模组电源入口按硬件规格增加低 ESR 储能电容。用示波器在模组 VBAT/5V 输入处抓短信发送瞬间的最低电压，比软件日志更容易确认欠压。

---

## 📄 开源许可

[MIT License](LICENSE)
