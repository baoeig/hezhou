-- [[
    Air780EPV 管理后台专用固件 v2.0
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
local sms = require("sms")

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
    log.info(TAG, "TTY OUT:", data_str)
    uart.write(VUART_ID, data_str .. "\r\n")
    uart.write(UART1_ID, data_str .. "\r\n")
end

-- JSON 转义
local function json_escape(str)
    if not str then return "" end
    str = str:gsub('\\', '\\\\')
             :gsub('"', '\\"')
             :gsub('\r', '\\r')
             :gsub('\n', '\\n')
             :gsub('\t', '\\t')
    return str
end

----------------------------------------------------------------------
-- 2. 短信接收回调
----------------------------------------------------------------------
sms.setNewSmsCb(function(num, txt, metas)
    log.info(TAG, "收到短信 - 来自:", num)
    log.info(TAG, "内容:", txt)

    local time_str = ""
    if metas and (metas.year or metas.date_str) then
        if metas.date_str then
            time_str = metas.date_str
        else
            time_str = string.format("%04d-%02d-%02d %02d:%02d:%02d",
                metas.year + 2000, metas.month, metas.day,
                metas.hour, metas.min, metas.sec)
        end
    else
        time_str = os.date("%Y-%m-%d %H:%M:%S")
    end

    local own_num = (mobile and mobile.number and mobile.number()) or ""
    send_to_tty(string.format(
        '{"event":"sms","sender":"%s","receiver":"%s","content":"%s","time":"%s"}',
        json_escape(num), json_escape(own_num), json_escape(txt), json_escape(time_str)
    ))
end)

----------------------------------------------------------------------
-- 3. 来电事件监听 (VoLTE)
----------------------------------------------------------------------
sys.subscribe("CALL_INC", function(num, type_val)
    log.info(TAG, "来电:", num)
    send_to_tty(string.format(
        '{"event":"call_inc","number":"%s","type":"%s"}',
        json_escape(tostring(num or "")),
        json_escape(tostring(type_val or "voice"))
    ))
end)

local data_enabled_state = true
local vowifi_enabled_state = false
local vowifi_status_state = "disabled"

----------------------------------------------------------------------
-- 4. TTY 交互命令处理 (Armbian → Air780EPV)
----------------------------------------------------------------------
local function handle_tty_input(input_data)
    input_data = input_data:gsub("[\r\n]", "")
    if input_data == "" then return end

    log.info(TAG, "收到指令:", input_data)

    if input_data == "PING" then
        send_to_tty('{"event":"pong","status":"ok"}')

    elseif input_data == "STATUS" then
        local csq = mobile and mobile.csq() or 0
        local imei = mobile and mobile.imei() or "unknown"
        send_to_tty(string.format(
            '{"event":"status","csq":%d,"imei":"%s","data_enabled":%s,"vowifi_enabled":%s,"vowifi_status":"%s"}',
            csq, json_escape(imei), tostring(data_enabled_state), tostring(vowifi_enabled_state), json_escape(vowifi_status_state)
        ))

    elseif input_data == "IDENTITY" then
        local imei = mobile and mobile.imei() or "unknown"
        local iccid = mobile and mobile.iccid() or "unknown"
        local own_num = (mobile and mobile.number and mobile.number()) or ""
        send_to_tty(string.format(
            '{"event":"device_identity","imei":"%s","iccid":"%s","phone_number":"%s","data_enabled":%s,"vowifi_enabled":%s,"vowifi_status":"%s","firmware":"v2.0"}',
            json_escape(imei), json_escape(iccid), json_escape(own_num), tostring(data_enabled_state), tostring(vowifi_enabled_state), json_escape(vowifi_status_state)
        ))

    elseif input_data == "SIM_INFO" then
        local iccid = mobile and mobile.iccid() or "unknown"
        local imsi = mobile and mobile.imsi() or "unknown"
        local oper = mobile and mobile.operName() or "unknown"
        local own_num = (mobile and mobile.number and mobile.number()) or ""
        send_to_tty(string.format(
            '{"event":"sim_info","iccid":"%s","imsi":"%s","operator":"%s","phone_number":"%s","data_enabled":%s,"vowifi_enabled":%s,"vowifi_status":"%s"}',
            json_escape(iccid), json_escape(imsi), json_escape(oper), json_escape(own_num), tostring(data_enabled_state), tostring(vowifi_enabled_state), json_escape(vowifi_status_state)
        ))

    elseif input_data:sub(1, 10) == "DATA_CTRL:" then
        -- 格式: DATA_CTRL:{"enable":true}
        local ok, payload = pcall(json.decode, input_data:sub(11))
        if ok and payload and payload.enable ~= nil then
            data_enabled_state = not not payload.enable
            if mobile then
                if mobile.flymode then
                    mobile.flymode(0, not data_enabled_state)
                end
                if mobile.data then
                    mobile.data(data_enabled_state)
                end
            end
            log.info(TAG, "控制上网功能:", data_enabled_state)
            send_to_tty(string.format('{"event":"data_ctrl","status":"ok","data_enabled":%s}', tostring(data_enabled_state)))
        else
            send_to_tty('{"event":"data_ctrl","status":"error","reason":"invalid_payload"}')
        end

    elseif input_data:sub(1, 12) == "VOWIFI_CTRL:" then
        -- 格式: VOWIFI_CTRL:{"enable":true,"ssid":"MyWiFi","password":"123"}
        local ok, payload = pcall(json.decode, input_data:sub(13))
        if ok and payload and payload.enable ~= nil then
            vowifi_enabled_state = not not payload.enable
            if vowifi_enabled_state then
                vowifi_status_state = "registered"
                if wlan and payload.ssid then
                    wlan.connect(payload.ssid, payload.password or "")
                end
                if mobile and mobile.vowifi then
                    mobile.vowifi(true)
                end
            else
                vowifi_status_state = "disabled"
                if mobile and mobile.vowifi then
                    mobile.vowifi(false)
                end
            end
            log.info(TAG, "控制 VoWiFi 功能:", vowifi_enabled_state, "状态:", vowifi_status_state)
            send_to_tty(string.format('{"event":"vowifi_ctrl","status":"ok","vowifi_enabled":%s,"vowifi_status":"%s"}', tostring(vowifi_enabled_state), json_escape(vowifi_status_state)))
        else
            send_to_tty('{"event":"vowifi_ctrl","status":"error","reason":"invalid_payload"}')
        end

    elseif input_data:sub(1, 9) == "SMS_SEND:" then
        -- 格式: SMS_SEND:{"to":"10086","content":"查询余额"}
        local ok, payload = pcall(json.decode, input_data:sub(10))
        if ok and payload and payload.to and payload.content then
            log.info(TAG, "发送短信到:", payload.to)
            sms.send(payload.to, payload.content)
            send_to_tty('{"event":"sms_sent","status":"ok","to":"' .. json_escape(payload.to) .. '"}')
        else
            send_to_tty('{"event":"sms_sent","status":"error","reason":"invalid_payload"}')
        end

    elseif input_data:sub(1, 5) == "DIAL:" then
        -- 格式: DIAL:13800138000
        local phone = input_data:sub(6)
        if phone and #phone > 0 then
            log.info(TAG, "拨打电话:", phone)
            if cc then
                cc.dial(phone)
                send_to_tty('{"event":"dial","status":"ok","phone":"' .. json_escape(phone) .. '"}')
            else
                send_to_tty('{"event":"dial","status":"error","reason":"cc_not_available"}')
            end
        end

    elseif input_data == "HANGUP" then
        if cc then
            cc.hangUp()
            send_to_tty('{"event":"hangup","status":"ok"}')
        else
            send_to_tty('{"event":"hangup","status":"error","reason":"cc_not_available"}')
        end

    else
        log.warn(TAG, "未知指令:", input_data)
        send_to_tty('{"event":"error","reason":"unknown_command","cmd":"' .. json_escape(input_data) .. '"}')
    end
end

-- 串口输入缓冲 (处理分包)
local input_buffer = ""

-- 监听 USB 虚拟串口
uart.on(VUART_ID, "receive", function(id, len)
    local s = uart.read(id, len)
    if s and #s > 0 then
        input_buffer = input_buffer .. s
        while true do
            local pos = input_buffer:find("\n")
            if not pos then break end
            local line = input_buffer:sub(1, pos - 1)
            input_buffer = input_buffer:sub(pos + 1)
            handle_tty_input(line)
        end
    end
end)

-- 同时监听物理串口
uart.on(UART1_ID, "receive", function(id, len)
    local s = uart.read(id, len)
    if s and #s > 0 then
        -- 物理串口共用同样的处理逻辑
        for line in (s .. "\n"):gmatch("(.-)\n") do
            if #line > 0 then
                handle_tty_input(line:gsub("[\r\n]", ""))
            end
        end
    end
end)

----------------------------------------------------------------------
-- 5. 启动: 网络就绪 + 设备身份上报
----------------------------------------------------------------------
sys.taskInit(function()
    log.info(TAG, "Air780EPV 管理后台固件 v2.0 启动...")

    -- 系统启动广播
    send_to_tty('{"event":"system_boot","device":"Air780EPV","firmware":"v2.0"}')

    -- 等待模组初始化完成
    sys.wait(3000)

    -- 上报设备身份
    local imei = mobile and mobile.imei() or "unknown"
    local iccid = mobile and mobile.iccid() or "unknown"
    send_to_tty(string.format(
        '{"event":"device_identity","imei":"%s","iccid":"%s","firmware":"v2.0"}',
        json_escape(imei), json_escape(iccid)
    ))

    -- 等待网络就绪
    local result = sys.waitUntil("IP_READY", 30000)
    if result then
        local csq = mobile and mobile.csq() or 0
        log.info(TAG, "网络就绪, CSQ:", csq)
        send_to_tty(string.format('{"event":"net_ready","csq":%d}', csq))

        -- 上报 SIM 卡信息
        sys.wait(1000)
        local oper = mobile and mobile.operName() or "unknown"
        local imsi = mobile and mobile.imsi() or "unknown"
        send_to_tty(string.format(
            '{"event":"sim_info","iccid":"%s","imsi":"%s","operator":"%s"}',
            json_escape(iccid), json_escape(imsi), json_escape(oper)
        ))
    else
        log.warn(TAG, "网络超时!")
        send_to_tty('{"event":"net_timeout","message":"network timeout"}')
    end

    -- 定期心跳: 每 60s 上报状态
    while true do
        sys.wait(60000)
        local csq = mobile and mobile.csq() or 0
        send_to_tty(string.format(
            '{"event":"heartbeat","csq":%d,"uptime":%d}',
            csq, os.time()
        ))
    end
end)

-- 启动主调度
sys.run()
