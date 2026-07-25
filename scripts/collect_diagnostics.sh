#!/bin/sh
# 收集 ModemHub、USB、内核和前一次启动日志。诊断包可能包含手机号码，请妥善保管。

set -u

stamp=$(date +%Y%m%d-%H%M%S)
work_dir=$(mktemp -d "/tmp/modemhub-diag-${stamp}.XXXXXX") || exit 1
report="$work_dir/report.txt"

section() {
    printf '\n===== %s =====\n' "$1" >>"$report"
}

run() {
    title=$1
    shift
    section "$title"
    "$@" >>"$report" 2>&1 || printf '[command failed, exit=%s]\n' "$?" >>"$report"
}

section "capture metadata"
printf 'captured_at=%s\n' "$(date --iso-8601=seconds 2>/dev/null || date)" >>"$report"
printf 'hostname=%s\n' "$(hostname 2>/dev/null || printf unknown)" >>"$report"
printf 'boot_id=%s\n' "$(cat /proc/sys/kernel/random/boot_id 2>/dev/null || printf unknown)" >>"$report"
printf 'uptime=%s\n' "$(cat /proc/uptime 2>/dev/null || printf unknown)" >>"$report"

run "system" uname -a
run "os release" sh -c 'cat /etc/os-release; if command -v armbianmonitor >/dev/null 2>&1; then armbianmonitor -v; fi'
run "boot history" last -x -n 30
run "service status" systemctl status modemhub --no-pager -l
run "service properties" systemctl show modemhub -p ActiveEnterTimestamp -p ExecMainStartTimestamp -p ExecMainExitTimestamp -p ExecMainCode -p ExecMainStatus -p NRestarts -p Result
run "modemhub journal current boot" journalctl -u modemhub -b --no-pager -o short-precise
run "modemhub journal previous boot" journalctl -u modemhub -b -1 --no-pager -o short-precise
run "kernel journal current boot" journalctl -k -b --no-pager -o short-precise
run "kernel journal previous boot" journalctl -k -b -1 --no-pager -o short-precise
run "kernel ring buffer" dmesg -T
run "USB devices" sh -c 'command -v lsusb >/dev/null 2>&1 && lsusb -tv; command -v lsusb >/dev/null 2>&1 && lsusb'
run "serial devices" sh -c 'ls -l /dev/ttyUSB* /dev/ttyACM* /dev/serial/by-id/* 2>/dev/null || true'
run "udev serial metadata" sh -c '
for port in /dev/ttyUSB* /dev/ttyACM*; do
    [ -e "$port" ] || continue
    printf "--- %s ---\n" "$port"
    udevadm info --query=property --name="$port" 2>&1
done'
run "power supplies" sh -c '
for file in /sys/class/power_supply/*/*; do
    [ -f "$file" ] || continue
    case "$file" in
        */uevent|*/status|*/online|*/voltage_now|*/voltage_min_design|*/current_now|*/current_max)
            printf "%s=" "$file"
            cat "$file" 2>/dev/null
            ;;
    esac
done'
run "thermal zones" sh -c '
for zone in /sys/class/thermal/thermal_zone*; do
    [ -d "$zone" ] || continue
    printf "%s type=" "$zone"
    cat "$zone/type" 2>/dev/null
    printf "%s temp=" "$zone"
    cat "$zone/temp" 2>/dev/null
done'
run "persistent crash logs" sh -c '
if [ -d /sys/fs/pstore ]; then
    find /sys/fs/pstore -maxdepth 1 -type f -print
    for file in /sys/fs/pstore/*; do
        [ -f "$file" ] || continue
        printf "--- %s ---\n" "$file"
        cat "$file"
    done
fi'

archive="/tmp/modemhub-diagnostics-${stamp}.tar.gz"
if tar -czf "$archive" -C "$work_dir" .; then
    printf '诊断包已生成: %s\n' "$archive"
    printf '原始目录保留在: %s\n' "$work_dir"
else
    printf '打包失败，原始日志位于: %s\n' "$work_dir" >&2
    exit 1
fi
