# 📡 ModemHub Air780EPV 模组固件目录 (Firmware)

本目录包含了 **Air780EPV** 模组所需要的 LuatOS 脚本以及官方底层 SoC 烧录固件文件。

---

## 📂 文件说明

| 文件名 | 类型 | 说明 |
| :--- | :--- | :--- |
| **[main.lua](file:///Users/elio/AntigravityProject/ModemHub/firmware/main.lua)** | LuatOS 脚本 | **核心逻辑**：自动解析串口指令、上报 IMEI/ICCID/本机号码、处理短信与 VoLTE 来电、控制蜂窝数据与 VoWiFi 切换。 |
| **`LuatOS-SoC_V1000_EC718P.soc`** | 底层固件 (SoC) | **适用于 Air780EP / Air780EPV**：移芯 EC718P 芯片平台的标准 LuatOS 底层固件（V1000 正式版）。 |
| **`LuatOS-SoC_V0002_EC718PV.soc`** | 底层固件 (SoC) | **适用于 Air780EPV**：移芯 EC718PV 通话/VoWiFi 特性适配底层固件。 |

---

## 🛠️ 烧录指引 (使用 LuatTools)

1. 打开合宙官方烧录工具 **LuatTools**。
2. 项目平台选择：**`EC718P`**。
3. 在烧录配置界面：
   - **基带固件 (SOC)**：点击浏览选择本目录下的 `LuatOS-SoC_V1000_EC718P.soc` 或 `LuatOS-SoC_V0002_EC718PV.soc`。
   - **脚本文件 (Lua)**：添加本目录下的 `main.lua`。
4. 点击 **下载固件 + 脚本**，按住开发板 **BOOT 键** 并重新插拔 USB 或按 **RESET 键** 进入 Boot 烧录模式。
5. 烧录完成后，将模组 USB 直连到 ModemHub 服务器（如 `192.168.5.136`），后台即可自动感知上线并管理。
