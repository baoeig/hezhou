-- 设备表
CREATE TABLE IF NOT EXISTS devices (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    imei        TEXT UNIQUE NOT NULL,
    name        TEXT DEFAULT '',
    phone_number TEXT DEFAULT '',
    data_enabled INTEGER DEFAULT 1,
    vowifi_enabled INTEGER DEFAULT 0,
    vowifi_status TEXT DEFAULT 'disabled',
    serial_port TEXT,
    status      TEXT DEFAULT 'offline',
    csq         INTEGER DEFAULT 0,
    iccid       TEXT DEFAULT '',
    imsi        TEXT DEFAULT '',
    operator    TEXT DEFAULT '',
    firmware    TEXT DEFAULT '',
    last_seen   DATETIME,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 短信表
CREATE TABLE IF NOT EXISTS sms_messages (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id   INTEGER NOT NULL,
    direction   TEXT NOT NULL,
    phone       TEXT NOT NULL,
    content     TEXT NOT NULL,
    status      TEXT DEFAULT 'received',
    sms_time    DATETIME,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (device_id) REFERENCES devices(id)
);

-- 来电记录表
CREATE TABLE IF NOT EXISTS call_logs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id   INTEGER NOT NULL,
    direction   TEXT NOT NULL,
    phone       TEXT NOT NULL,
    duration    INTEGER DEFAULT 0,
    call_time   DATETIME,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (device_id) REFERENCES devices(id)
);

-- 转发规则表
CREATE TABLE IF NOT EXISTS forward_rules (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    name            TEXT NOT NULL,
    device_id       INTEGER,
    match_phone     TEXT DEFAULT '*',
    match_content   TEXT DEFAULT '*',
    action          TEXT NOT NULL,
    target          TEXT NOT NULL,
    enabled         INTEGER DEFAULT 1,
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 系统配置表
CREATE TABLE IF NOT EXISTS settings (
    key         TEXT PRIMARY KEY,
    value       TEXT NOT NULL,
    updated_at  DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 通知渠道表
CREATE TABLE IF NOT EXISTS notification_channels (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    type        TEXT NOT NULL,
    config      TEXT NOT NULL,
    msg_type    TEXT NOT NULL DEFAULT 'card',
    events      TEXT NOT NULL DEFAULT '["sms","call","online","offline"]',
    devices     TEXT NOT NULL DEFAULT '["*"]',
    enabled     INTEGER DEFAULT 1,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 索引
CREATE INDEX IF NOT EXISTS idx_sms_device ON sms_messages(device_id);
CREATE INDEX IF NOT EXISTS idx_sms_time ON sms_messages(sms_time);
CREATE INDEX IF NOT EXISTS idx_sms_phone ON sms_messages(phone);
CREATE INDEX IF NOT EXISTS idx_calls_device ON call_logs(device_id);
CREATE INDEX IF NOT EXISTS idx_calls_time ON call_logs(call_time);
CREATE INDEX IF NOT EXISTS idx_devices_imei ON devices(imei);
