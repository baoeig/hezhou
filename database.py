# -*- coding: utf-8 -*-
"""
数据库连接与初始化 (aiosqlite)
"""
import os
import aiosqlite
import config

_db: aiosqlite.Connection | None = None


async def get_db() -> aiosqlite.Connection:
    """获取全局数据库连接"""
    global _db
    if _db is None:
        os.makedirs(os.path.dirname(config.DATABASE_PATH), exist_ok=True)
        _db = await aiosqlite.connect(config.DATABASE_PATH)
        _db.row_factory = aiosqlite.Row
        await _db.execute("PRAGMA journal_mode=WAL")
        await _db.execute("PRAGMA foreign_keys=ON")
    return _db


async def init_db():
    """初始化数据库 (建表)"""
    db = await get_db()
    schema_path = os.path.join(config.BASE_DIR, "schema.sql")
    with open(schema_path, "r", encoding="utf-8") as f:
        sql = f.read()
    await db.executescript(sql)
    try:
        await db.execute("ALTER TABLE devices ADD COLUMN phone_number TEXT DEFAULT ''")
    except Exception:
        pass
    try:
        await db.execute("ALTER TABLE devices ADD COLUMN data_enabled INTEGER DEFAULT 1")
    except Exception:
        pass
    try:
        await db.execute("ALTER TABLE devices ADD COLUMN vowifi_enabled INTEGER DEFAULT 0")
    except Exception:
        pass
    try:
        await db.execute("ALTER TABLE devices ADD COLUMN vowifi_status TEXT DEFAULT 'disabled'")
    except Exception:
        pass
    try:
        await db.execute("ALTER TABLE notification_channels ADD COLUMN devices TEXT NOT NULL DEFAULT '[\"*\"]'")
    except Exception:
        pass
    try:
        await db.execute("ALTER TABLE notification_channels ADD COLUMN msg_type TEXT NOT NULL DEFAULT 'card'")
    except Exception:
        pass
    await db.commit()


async def close_db():
    """关闭数据库连接"""
    global _db
    if _db:
        await _db.close()
        _db = None
