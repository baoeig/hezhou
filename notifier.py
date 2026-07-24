# -*- coding: utf-8 -*-
"""
多渠道消息通知中心 (Notifier Module)
支持渠道:
- 企业微信 Webhook
- 飞书 Webhook (Lark / Feishu Interactive Card)
- Telegram Bot (Bot Token + Chat ID)
- 钉钉 Webhook
- 自定义 HTTP Webhook
"""
import json
import logging
import urllib.request
import urllib.parse
from datetime import datetime

from database import get_db

logger = logging.getLogger("notifier")


async def send_event_notification(event_type: str, title: str, text_content: str, extra: dict = None):
    """
    根据事件类型 (sms, call, online, offline 等) 异步广播发送通知给所有已启用的匹配渠道
    """
    db = await get_db()
    cursor = await db.execute(
        "SELECT * FROM notification_channels WHERE enabled = 1"
    )
    rows = await cursor.fetchall()
    if not rows:
        return

    extra = extra or {}

    for row in rows:
        channel_id = row["id"]
        channel_name = row["name"]
        channel_type = row["type"]
        config_str = row["config"]
        events_str = row["events"]
        devices_str = row["devices"] if "devices" in row.keys() else '["*"]'

        try:
            enabled_events = json.loads(events_str) if events_str else []
        except Exception:
            enabled_events = ["sms", "call", "online", "offline"]

        # 事件过滤
        if event_type not in enabled_events and "*" not in enabled_events:
            continue

        try:
            target_devices = json.loads(devices_str) if devices_str else ["*"]
        except Exception:
            target_devices = ["*"]

        # 设备过滤
        event_imei = extra.get("imei", "")
        if "*" not in target_devices and event_imei and event_imei not in target_devices:
            continue

        try:
            cfg = json.loads(config_str)
        except Exception:
            logger.error(f"通知渠道 [{channel_name}] 配置 JSON 解析失败")
            continue

        try:
            await _dispatch_single(channel_type, cfg, event_type, title, text_content, extra)
            logger.info(f"✅ 通知发送成功 [{channel_name} / {channel_type}] -> {title}")
        except Exception as e:
            logger.error(f"❌ 通知发送失败 [{channel_name} / {channel_type}]: {e}")


async def test_channel(channel_type: str, config: dict, test_type: str = "test", message: str = "") -> tuple[bool, str]:
    """测试单个通知渠道 (支持按 sms/call/online/test 模拟)"""
    title_map = {
        "sms": "📩 模拟接收新短信测试",
        "call": "📞 模拟 VoLTE 来电测试",
        "online": "🟢 模拟设备上线通知测试",
        "offline": "🔴 模拟设备掉线通知测试",
        "test": "🧪 ModemHub 通知功能测试"
    }
    title = title_map.get(test_type, "🧪 ModemHub 通知测试")
    text_content = message or "这是一条来自 ModemHub 统一蜂窝模组管理后台的联通性测试通知消息。"
    extra = {
        "device_phone": "13800008888",
        "device_name": "测试蜂窝模组",
        "sender": "10086",
        "phone": "10086",
        "time": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "imei": "864500000000000",
        "port": "/dev/ttyUSB0"
    }
    try:
        await _dispatch_single(channel_type, config, test_type, title, text_content, extra)
        return True, "测试通知发送成功！"
    except Exception as e:
        return False, f"发送失败: {str(e)}"


async def _dispatch_single(channel_type: str, cfg: dict, event_type: str, title: str, content: str, extra: dict):
    """根据渠道类型与消息模式 (text/card/markdown) 构造 Payload 并通过 HTTP 发送"""
    msg_type = cfg.get("msg_type", "card")
    receiver = extra.get("device_phone") or extra.get("receiver") or extra.get("imei") or "-"
    sender = extra.get('sender', extra.get('phone', '-'))
    time_str = extra.get('time', datetime.now().strftime('%Y-%m-%d %H:%M:%S'))

    plain_text_body = f"[{title}]\n本机卡号: {receiver}\n对方号码: {sender}\n发生时间: {time_str}\n消息内容:\n{content}"

    if channel_type == "wechat":
        webhook_url = cfg.get("webhook_url", "").strip()
        if not webhook_url:
            raise ValueError("未配置企业微信 Webhook URL")

        if msg_type == "text":
            payload = {
                "msgtype": "text",
                "text": {"content": plain_text_body}
            }
        else:
            markdown_lines = [
                f"### {title}",
                f"> **本机号码**: `{receiver}`",
                f"> **发件/来电者**: `{sender}`",
                f"> **发生时间**: `{time_str}`",
                f"> **详细内容**: ",
                f'> <font color="comment">{content}</font>'
            ]
            payload = {
                "msgtype": "markdown",
                "markdown": {"content": "\n".join(markdown_lines)}
            }
        _post_json(webhook_url, payload)

    elif channel_type == "feishu":
        webhook_url = cfg.get("webhook_url", "").strip()
        if not webhook_url:
            raise ValueError("未配置飞书 Webhook URL")

        if msg_type == "text":
            payload = {
                "msg_type": "text",
                "content": {"text": plain_text_body}
            }
        else:
            payload = {
                "msg_type": "interactive",
                "card": {
                    "header": {
                        "title": {"tag": "plain_text", "content": title},
                        "template": "blue" if event_type in ("sms", "test") else ("orange" if event_type == "call" else "green")
                    },
                    "elements": [
                        {
                            "tag": "div",
                            "fields": [
                                {"is_short": True, "text": {"tag": "lark_md", "content": f"**本机号码:**\n{receiver}"}},
                                {"is_short": True, "text": {"tag": "lark_md", "content": f"**对方号码:**\n{sender}"}},
                                {"is_short": False, "text": {"tag": "lark_md", "content": f"**时间:** {time_str}"}}
                            ]
                        },
                        {"tag": "hr"},
                        {
                            "tag": "div",
                            "text": {"tag": "lark_md", "content": f"**内容:**\n{content}"}
                        }
                    ]
                }
            }
        _post_json(webhook_url, payload)

    elif channel_type == "telegram":
        bot_token = cfg.get("bot_token", "").strip()
        chat_id = cfg.get("chat_id", "").strip()
        if not bot_token or not chat_id:
            raise ValueError("未配置 Telegram Bot Token 或 Chat ID")

        tg_url = f"https://api.telegram.org/bot{bot_token}/sendMessage"

        if msg_type == "text":
            payload = {
                "chat_id": chat_id,
                "text": plain_text_body
            }
        else:
            msg_text = (
                f"<b>{title}</b>\n\n"
                f"📱 <b>本机号码:</b> <code>{receiver}</code>\n"
                f"👤 <b>对方号码:</b> <code>{sender}</code>\n"
                f"⏰ <b>时间:</b> {time_str}\n\n"
                f"📝 <b>内容:</b>\n{content}"
            )
            payload = {
                "chat_id": chat_id,
                "text": msg_text,
                "parse_mode": "HTML"
            }
        _post_json(tg_url, payload)

    elif channel_type == "dingtalk":
        webhook_url = cfg.get("webhook_url", "").strip()
        if not webhook_url:
            raise ValueError("未配置钉钉 Webhook URL")

        if msg_type == "text":
            payload = {
                "msgtype": "text",
                "text": {"content": plain_text_body}
            }
        else:
            markdown_text = (
                f"### {title}\n\n"
                f"- **本机号码**: `{receiver}`\n"
                f"- **对方号码**: `{sender}`\n"
                f"- **时间**: `{time_str}`\n\n"
                f"**内容**:\n> {content}"
            )
            payload = {
                "msgtype": "markdown",
                "markdown": {
                    "title": title,
                    "text": markdown_text
                }
            }
        _post_json(webhook_url, payload)

    elif channel_type == "webhook":
        webhook_url = cfg.get("webhook_url", "").strip()
        if not webhook_url:
            raise ValueError("未配置自定义 Webhook URL")

        payload = {
            "event": event_type,
            "msg_type": msg_type,
            "title": title,
            "content": content,
            "device_phone": receiver,
            "sender": sender,
            "time": time_str,
            "extra": extra
        }
        _post_json(webhook_url, payload)

    else:
        raise ValueError(f"不支持的通知渠道类型: {channel_type}")


def _post_json(url: str, payload: dict, timeout: int = 10):
    """发送 HTTP POST JSON 请求"""
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json; charset=utf-8"},
        method="POST"
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        if resp.status >= 400:
            raise RuntimeError(f"HTTP 请求失败, code={resp.status}")
