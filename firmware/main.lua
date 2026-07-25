PROJECT = "ModemHub"
VERSION = "2.0.2"

--[[
    Air780EPV 管理后台专用固件 v2.0.2
    芯片平台: 移芯 EC718PV (Air780EPV)
    固件类型: LuatOS-SoC_EC718P

    功能:
    1. USB 虚拟串口 + 物理串口双通道输出
    2. 短信接收 → JSON 上报
    3. 短信发送 (接收串口指令)
    4. 来电事件上报 (VoLTE)
    5. 设备身份自动上报 (IMEI/ICCID)
    6. SIM 卡信息查询
    7. 设备状态查询 (信号/IMEI)
    8. 拨号/挂断控制
]]

local sys = require("sys")

local TAG = "HEZHOU"

----------------------------------------------------------------------
-- 1. 串口配置
----------------------------------------------------------------------
local VUART_ID = uart.VUART_0
local UART1_ID = 1

uart.setup(VUART_ID, 115200, 8, 1, uart.NONE)
uart.setup(UART1_ID, 115200, 8, 1, uart.NONE)

-- 统一发送到串口
local function send_to_tty(data_str)
    data_str = tostring(data_str or "")
    -- 不在固件日志中打印完整 JSON，短信正文会通过协议发送但不应重复落日志。
    log.info(TAG, "TTY OUT 字节数:", #data_str)
    local frame = data_str .. "\r\n"
    local usb_ok, usb_err = pcall(uart.write, VUART_ID, frame)
    if not usb_ok then log.error(TAG, "VUART 写入失败:", usb_err) end

    local uart_ok, uart_err = pcall(uart.write, UART1_ID, frame)
    if not uart_ok then log.error(TAG, "UART1 写入失败:", uart_err) end
    return usb_ok or uart_ok
end

-- 统一使用核心 json 库编码，避免短信正文中的引号或控制字符破坏协议。
local function emit_event(event_data)
    local ok, payload = pcall(json.encode, event_data)
    if not ok or type(payload) ~= "string" then
        log.error(TAG, "JSON 编码失败:", payload)
        return false
    end
    return send_to_tty(payload)
end

-- 安全调用可选核心接口。
local function call_api(api, method_name, ...)
    if not api then return false, "api_unavailable" end

    local method = api[method_name]
    if type(method) ~= "function" then
        return false, method_name .. "_unsupported"
    end
    return pcall(method, ...)
end

-- 安全调用 mobile 接口。不同底包提供的接口可能不同，缺失时不退出 Lua VM。
local function mobile_call(method_name, default_value, ...)
    local ok, value = call_api(mobile, method_name, ...)
    if not ok then
        log.warn(TAG, "mobile 接口调用失败:", method_name, value)
        return default_value
    end
    if value == nil then return default_value end
    return value
end

-- 轻量运行状态快照。所有可选接口都通过 pcall 调用，旧底包不支持时不会影响业务。
local function diagnostic_snapshot()
    local ticks_ok, ticks = call_api(mcu, "ticks")
    local uptime_ms = ticks_ok and math.floor(tonumber(ticks) or 0) or 0
    local power_ok, power_reason = call_api(rtos, "poweron_reason")
    local reset_ok, reset_reason = call_api(pm, "lastReson")
    return {
        uptime_ms = uptime_ms,
        lua_mem_kb = math.floor(collectgarbage("count")),
        power_on_reason = power_ok and tostring(power_reason) or "unsupported",
        reset_reason = reset_ok and tostring(reset_reason) or "unsupported",
    }
end

local function add_diagnostics(event_data)
    local diag = diagnostic_snapshot()
    for key, value in pairs(diag) do event_data[key] = value end
    return event_data
end

local function safe_command_summary(input_data)
    if input_data:sub(1, 9) == "SMS_SEND:" then
        local ok, payload = pcall(json.decode, input_data:sub(10))
        if ok and type(payload) == "table" then
            return string.format("SMS_SEND to=%s content_bytes=%d",
                tostring(payload.to or ""), #tostring(payload.content or ""))
        end
        return "SMS_SEND invalid_payload"
    end
    if input_data:sub(1, 12) == "VOWIFI_CTRL:" then
        return "VOWIFI_CTRL payload_redacted"
    end
    return input_data
end

-- 当前 EC718PV V2001 底包没有运营商名称接口，根据 IMSI 的 MCC/MNC 判断。
local OPERATOR_BY_MCCMNC = {
    ["46000"] = "中国移动", ["46002"] = "中国移动",
    ["46004"] = "中国移动", ["46007"] = "中国移动",
    ["46008"] = "中国移动", ["46013"] = "中国移动",
    ["46001"] = "中国联通", ["46006"] = "中国联通",
    ["46009"] = "中国联通", ["46010"] = "中国联通",
    ["46003"] = "中国电信", ["46005"] = "中国电信",
    ["46011"] = "中国电信", ["46012"] = "中国电信",
    ["46015"] = "中国广电",
}

local function get_operator_name(imsi)
    imsi = tostring(imsi or "")
    if #imsi < 5 then return "unknown" end
    local mccmnc = imsi:sub(1, 5)
    return OPERATOR_BY_MCCMNC[mccmnc] or mccmnc
end

local function sms_time(metas)
    if type(metas) == "table" then
        if metas.date_str then return tostring(metas.date_str) end

        local year = tonumber(metas.year)
        local month = tonumber(metas.mon or metas.month)
        local day = tonumber(metas.day)
        local hour = tonumber(metas.hour) or 0
        local minute = tonumber(metas.min) or 0
        local second = tonumber(metas.sec) or 0
        if year and month and day then
            if year < 100 then year = year + 2000 end
            return string.format("%04d-%02d-%02d %02d:%02d:%02d",
                year, month, day, hour, minute, second)
        end
    end
    return os.date("%Y-%m-%d %H:%M:%S")
end

----------------------------------------------------------------------
-- 2. 短信接收回调
----------------------------------------------------------------------
local sms_rx_seq = 0
local sms_tx_seq = 0

sms.setNewSmsCb(function(num, txt, metas)
    sms_rx_seq = sms_rx_seq + 1
    local seq = sms_rx_seq
    local sender = tostring(num or "")
    local content = tostring(txt or "")
    local content_bytes = #content

    -- 先上报 callback_enter；若随后发生硬复位，主机端仍能定位到最后阶段。
    emit_event(add_diagnostics({
        event = "sms_diag",
        phase = "rx_callback_enter",
        seq = seq,
        sender = sender,
        content_bytes = content_bytes,
    }))

    local ok, err = xpcall(function()
        log.info(TAG, "收到短信 - 来自:", sender, "字节数:", content_bytes, "序号:", seq)
        local own_num = mobile_call("number", "")
        emit_event(add_diagnostics({
            event = "sms",
            sender = sender,
            receiver = tostring(own_num or ""),
            content = content,
            content_bytes = content_bytes,
            seq = seq,
            time = sms_time(metas),
        }))
    end, function(message)
        return tostring(message)
    end)

    if ok then
        emit_event(add_diagnostics({event = "sms_diag", phase = "rx_callback_done", seq = seq}))
    else
        log.error(TAG, "短信回调异常:", err)
        emit_event(add_diagnostics({
            event = "sms_error",
            phase = "rx_callback_error",
            seq = seq,
            status = "error",
            reason = tostring(err),
        }))
    end
end)

----------------------------------------------------------------------
-- 3. 来电事件监听 (VoLTE)
----------------------------------------------------------------------
local incoming_call_active = false

sys.subscribe("CC_IND", function(status)
    log.info(TAG, "通话状态:", status)

    if status == "INCOMINGCALL" and not incoming_call_active then
        incoming_call_active = true
        local ok, number = call_api(cc, "lastNum")
        if not ok then number = "" end
        emit_event({
            event = "call_inc",
            number = tostring(number or ""),
            type = "voice",
        })
    elseif status == "DISCONNECTED" then
        incoming_call_active = false
    end
end)

local data_enabled_state = true
local vowifi_enabled_state = false
local vowifi_status_state = "disabled"
local network_ready = false

sys.subscribe("IP_READY", function()
    network_ready = true
end)

sys.subscribe("IP_LOSE", function()
    network_ready = false
    emit_event({event = "net_lost"})
end)

local function report_sim_info()
    local iccid = mobile_call("iccid", "unknown")
    local imsi = mobile_call("imsi", "unknown")
    local own_num = mobile_call("number", "")
    emit_event({
        event = "sim_info",
        iccid = tostring(iccid or "unknown"),
        imsi = tostring(imsi or "unknown"),
        operator = get_operator_name(imsi),
        phone_number = tostring(own_num or ""),
        data_enabled = data_enabled_state,
        vowifi_enabled = vowifi_enabled_state,
        vowifi_status = vowifi_status_state,
    })
end

----------------------------------------------------------------------
-- 4. TTY 交互命令处理 (Armbian → Air780EPV)
----------------------------------------------------------------------
local function handle_tty_input(input_data)
    input_data = input_data:gsub("[\r\n]", "")
    if input_data == "" then return end

    log.info(TAG, "收到指令:", safe_command_summary(input_data))

    if input_data == "PING" then
        emit_event({event = "pong", status = "ok"})

    elseif input_data == "STATUS" then
        local csq = mobile_call("csq", 0)
        local imei = mobile_call("imei", "unknown")
        emit_event({
            event = "status",
            csq = tonumber(csq) or 0,
            imei = tostring(imei or "unknown"),
            data_enabled = data_enabled_state,
            vowifi_enabled = vowifi_enabled_state,
            vowifi_status = vowifi_status_state,
        })

    elseif input_data == "IDENTITY" then
        local imei = mobile_call("imei", "unknown")
        local iccid = mobile_call("iccid", "unknown")
        local own_num = mobile_call("number", "")
        emit_event({
            event = "device_identity",
            imei = tostring(imei or "unknown"),
            iccid = tostring(iccid or "unknown"),
            phone_number = tostring(own_num or ""),
            data_enabled = data_enabled_state,
            vowifi_enabled = vowifi_enabled_state,
            vowifi_status = vowifi_status_state,
            firmware = VERSION,
        })

    elseif input_data == "SIM_INFO" then
        report_sim_info()

    elseif input_data:sub(1, 10) == "DATA_CTRL:" then
        -- 格式: DATA_CTRL:{"enable":true}
        local ok, payload = pcall(json.decode, input_data:sub(11))
        if ok and type(payload) == "table" and payload.enable ~= nil then
            local requested_state = not not payload.enable
            local called, reason = call_api(mobile, "flymode", 0, not requested_state)
            if called then
                data_enabled_state = requested_state
                log.info(TAG, "控制蜂窝网络:", data_enabled_state)
                emit_event({event = "data_ctrl", status = "ok", data_enabled = data_enabled_state})
            else
                log.warn(TAG, "控制蜂窝网络失败:", reason)
                emit_event({
                    event = "data_ctrl",
                    status = "error",
                    data_enabled = data_enabled_state,
                    reason = tostring(reason),
                })
            end
        else
            emit_event({event = "data_ctrl", status = "error", data_enabled = data_enabled_state, reason = "invalid_payload"})
        end

    elseif input_data:sub(1, 12) == "VOWIFI_CTRL:" then
        -- 格式: VOWIFI_CTRL:{"enable":true,"ssid":"MyWiFi","password":"123"}
        local ok, payload = pcall(json.decode, input_data:sub(13))
        if ok and type(payload) == "table" and payload.enable ~= nil then
            local requested_state = not not payload.enable
            local has_vowifi = mobile and type(mobile.vowifi) == "function"
            if has_vowifi then
                if requested_state and payload.ssid and payload.ssid ~= "" then
                    local wifi_ok, wifi_reason = call_api(wlan, "connect", tostring(payload.ssid), tostring(payload.password or ""))
                    if not wifi_ok then
                        log.warn(TAG, "WiFi 连接接口不可用:", wifi_reason)
                    end
                end

                local called, reason = call_api(mobile, "vowifi", requested_state)
                if not called then
                    vowifi_enabled_state = false
                    vowifi_status_state = "error"
                    emit_event({
                        event = "vowifi_ctrl",
                        status = "error",
                        vowifi_enabled = false,
                        vowifi_status = vowifi_status_state,
                        reason = tostring(reason),
                    })
                    return
                end
                vowifi_enabled_state = requested_state
                vowifi_status_state = requested_state and "enabled" or "disabled"
                emit_event({
                    event = "vowifi_ctrl",
                    status = "ok",
                    vowifi_enabled = vowifi_enabled_state,
                    vowifi_status = vowifi_status_state,
                })
            else
                vowifi_enabled_state = false
                vowifi_status_state = requested_state and "unsupported" or "disabled"
                log.warn(TAG, "当前底包不支持 VoWiFi")
                emit_event({
                    event = "vowifi_ctrl",
                    status = "error",
                    vowifi_enabled = false,
                    vowifi_status = vowifi_status_state,
                    reason = "vowifi_unsupported",
                })
            end
        else
            emit_event({event = "vowifi_ctrl", status = "error", reason = "invalid_payload"})
        end

    elseif input_data:sub(1, 9) == "SMS_SEND:" then
        -- 格式: SMS_SEND:{"to":"10086","content":"查询余额"}
        local ok, payload = pcall(json.decode, input_data:sub(10))
        if ok and type(payload) == "table" and payload.to and payload.content then
            sms_tx_seq = sms_tx_seq + 1
            local seq = sms_tx_seq
            local to = tostring(payload.to)
            local content = tostring(payload.content)
            log.info(TAG, "发送短信到:", to, "字节数:", #content, "序号:", seq)
            emit_event(add_diagnostics({
                event = "sms_diag",
                phase = "tx_submit_enter",
                seq = seq,
                to = to,
                content_bytes = #content,
            }))
            local called, accepted = call_api(sms, "send", to, content)
            if called and accepted then
                -- V2001 底包只返回“已提交到短信模块”，没有最终发送结果事件。
                emit_event(add_diagnostics({
                    event = "sms_sent",
                    phase = "tx_submit_done",
                    seq = seq,
                    status = "queued",
                    to = to,
                    content_bytes = #content,
                }))
            else
                emit_event(add_diagnostics({
                    event = "sms_error",
                    phase = "tx_submit_error",
                    seq = seq,
                    status = "error",
                    to = to,
                    content_bytes = #content,
                    reason = tostring(accepted),
                }))
            end
        else
            emit_event({event = "sms_error", status = "error", reason = "invalid_payload"})
        end

    elseif input_data:sub(1, 5) == "DIAL:" then
        -- 格式: DIAL:13800138000
        local phone = input_data:sub(6)
        if phone and #phone > 0 then
            log.info(TAG, "拨打电话:", phone)
            local called, reason = call_api(cc, "dial", 0, phone)
            if called then
                emit_event({event = "dial", status = "ok", phone = phone})
            else
                emit_event({event = "dial", status = "error", reason = tostring(reason)})
            end
        else
            emit_event({event = "dial", status = "error", reason = "invalid_phone"})
        end

    elseif input_data == "HANGUP" then
        local called, reason = call_api(cc, "hangUp", 0)
        if called then
            emit_event({event = "hangup", status = "ok"})
        else
            emit_event({event = "hangup", status = "error", reason = tostring(reason)})
        end

    else
        log.warn(TAG, "未知指令:", input_data)
        emit_event({event = "error", reason = "unknown_command", cmd = input_data})
    end
end

-- 两个串口分别缓存，正确处理粘包和分包，并限制异常输入占用的内存。
local UART_BUFFER_LIMIT = 4096
local uart_buffers = {}

local function process_uart_data(id, chunk)
    local buffer = (uart_buffers[id] or "") .. chunk
    if #buffer > UART_BUFFER_LIMIT then
        log.warn(TAG, "串口输入超长，已丢弃:", id, #buffer)
        uart_buffers[id] = ""
        emit_event({event = "error", reason = "uart_buffer_overflow", port = id})
        return
    end

    while true do
        local pos = buffer:find("\n", 1, true)
        if not pos then break end

        local line = buffer:sub(1, pos - 1):gsub("\r$", "")
        buffer = buffer:sub(pos + 1)
        if line ~= "" then
            local ok, err = pcall(handle_tty_input, line)
            if not ok then
                log.error(TAG, "处理串口命令失败:", err)
                emit_event({event = "error", reason = "command_exception", message = tostring(err)})
            end
        end
    end
    uart_buffers[id] = buffer
end

local function register_uart_receiver(uart_id)
    uart.on(uart_id, "receive", function(id)
        -- 回调中的 len 只代表触发时的可读量；循环读取可避免高速输入残留。
        while true do
            local chunk = uart.read(id, 128)
            if not chunk or chunk == "" then break end
            process_uart_data(id, chunk)
        end
    end)
end

register_uart_receiver(VUART_ID)
register_uart_receiver(UART1_ID)

----------------------------------------------------------------------
-- 5. 启动: 网络就绪 + 设备身份上报
----------------------------------------------------------------------
local function main_task()
    log.info(TAG, "Air780EPV 管理后台固件", VERSION, "启动...")

    -- 系统启动广播
    emit_event(add_diagnostics({event = "system_boot", device = "Air780EPV", firmware = VERSION}))

    -- 等待模组初始化完成
    sys.wait(3000)

    -- 从底包读取真实飞行模式，避免状态初值与设备不一致。
    local flymode = mobile_call("flymode", false, 0)
    data_enabled_state = flymode ~= true

    -- 上报设备身份
    local imei = mobile_call("imei", "unknown")
    local iccid = mobile_call("iccid", "unknown")
    local own_num = mobile_call("number", "")
    emit_event({
        event = "device_identity",
        imei = tostring(imei or "unknown"),
        iccid = tostring(iccid or "unknown"),
        phone_number = tostring(own_num or ""),
        data_enabled = data_enabled_state,
        vowifi_enabled = vowifi_enabled_state,
        vowifi_status = vowifi_status_state,
        firmware = VERSION,
    })

    -- SIM 信息不依赖 IP_READY，先上报一次，避免网络注册失败时信息一直为空。
    report_sim_info()

    -- 等待网络就绪
    local result = network_ready
    if not result then
        result = sys.waitUntil("IP_READY", 30000)
    end
    if result then
        network_ready = true
        local csq = mobile_call("csq", 0)
        log.info(TAG, "网络就绪, CSQ:", csq)
        emit_event({event = "net_ready", csq = tonumber(csq) or 0})

        -- 网络注册后再次读取，部分 SIM 的 IMSI/本机号此时才可用。
        sys.wait(1000)
        report_sim_info()
    else
        log.warn(TAG, "网络超时!")
        emit_event({event = "net_timeout", message = "network timeout"})
    end

    -- 定期心跳: 每 60s 上报状态
    while true do
        sys.wait(60000)
        local csq = mobile_call("csq", 0)
        local ticks_ok, ticks = call_api(mcu, "ticks")
        local uptime = ticks_ok and math.floor((tonumber(ticks) or 0) / 1000) or 0
        emit_event({
            event = "status",
            csq = tonumber(csq) or 0,
            imei = tostring(mobile_call("imei", "unknown") or "unknown"),
            data_enabled = data_enabled_state,
            vowifi_enabled = vowifi_enabled_state,
            vowifi_status = vowifi_status_state,
            uptime = uptime,
        })
    end
end

-- 捕获主任务中的意外异常，保留串口诊断能力，避免 Lua VM 退出后循环重启。
sys.taskInit(function()
    local ok, err = xpcall(main_task, function(message)
        return tostring(message)
    end)
    if not ok then
        log.error(TAG, "主任务异常:", err)
        emit_event({event = "fatal_error", message = tostring(err)})
        while true do sys.wait(60000) end
    end
end)

-- 启动主调度
sys.run()
