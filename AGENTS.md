# AGENTS.md

## Cursor Cloud specific instructions

ModemHub is a single Python FastAPI service (API + embedded vanilla-JS SPA + SQLite),
plus LuatOS firmware in `firmware/` (hardware only, not runnable here). There is no
frontend build step, no npm, and no automated test suite or linter configured.

### Running the app (dev)
- Use the project venv: `source .venv/bin/activate` (the update script creates/refreshes it).
- Start with hot reload: `DEBUG=true python app.py` (serves on `0.0.0.0:8000`).
  Standard run is `python app.py` (see `README.md`). `DEBUG=true` enables Uvicorn reload.
- SQLite lives at `data/modemhub.db` and is auto-created on startup via `init_db()`
  (`database.py` + `schema.sql`). The `data/` dir and `*.db` are gitignored.

### Non-obvious caveats
- No physical modem hardware exists in the cloud VM. The serial manager scans
  `/dev/ttyUSB*` / `/dev/ttyACM*` and simply finds nothing — the app, Web UI,
  WebSocket, system-metrics dashboard, and DB-backed features (e.g. notification
  channels) all still run fine. SMS/call/SIM flows require a real Air780EPV modem.
- The system metrics endpoint is `/api/system/status` (not `/api/system`).
  `temperature` is `null` on non-ARM hosts (expected).
- To exercise modem-specific flows without hardware, you must simulate a serial
  device (e.g. a `socat` PTY feeding the JSON-line protocol from `serial_manager.py`).
- API surface: `/api/devices`, `/api/sms`, `/api/calls`, `/api/system/status`,
  `/api/notifications/channels`, and the `/ws` WebSocket. The SPA is mounted at `/`.
