/**
 * 首页概览视图
 */
Views.dashboard = {
    async render(container) {
        container.innerHTML = `
            <div class="stats-grid" id="dash-stats"></div>
            <div id="dash-health"></div>
            <div class="dashboard-columns" id="dash-cols">
                <div class="card dashboard-panel">
                    <div class="card-header dashboard-card-header">
                        <div>
                            <h3>📡 设备状态</h3>
                            <span class="card-header-subtitle">在线、信号与心跳一览</span>
                        </div>
                        <a href="#devices" class="dashboard-card-link">设备管理 →</a>
                    </div>
                    <div class="card-body" id="dash-devices"><div class="empty-state"><p>加载中...</p></div></div>
                </div>
                <div class="card dashboard-panel">
                    <div class="card-header dashboard-card-header">
                        <div>
                            <h3>💬 最近短信</h3>
                            <span class="card-header-subtitle">明确显示发送方向与经过的 SIM 卡</span>
                        </div>
                        <a href="#sms" class="dashboard-card-link">查看全部 →</a>
                    </div>
                    <div class="card-body dashboard-sms-list" id="dash-sms"><div class="empty-state"><p>加载中...</p></div></div>
                </div>
            </div>
            <div class="card">
                <div class="card-header dashboard-card-header">
                    <div>
                        <h3>🖥️ 主机资源</h3>
                        <span class="card-header-subtitle">Armbian 实时运行状态</span>
                    </div>
                    <a href="#system" class="dashboard-card-link">系统监控 →</a>
                </div>
                <div class="card-body" id="dash-system"></div>
            </div>
        `;
        await this.refresh();
    },

    escapeHtml(value) {
        return String(value ?? '').replace(/[&<>'"]/g, ch => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
        })[ch]);
    },

    signalInfo(csq, online = true) {
        if (!online) return { label: '离线', detail: '暂无实时信号', className: 'muted' };
        const value = Number(csq);
        if (!Number.isFinite(value) || value < 0 || value === 99) {
            return { label: '未知', detail: 'CSQ -', className: 'muted' };
        }
        const dbm = -113 + (2 * value);
        if (value >= 20) return { label: '良好', detail: `CSQ ${value} · ${dbm} dBm`, className: 'green' };
        if (value >= 15) return { label: '一般', detail: `CSQ ${value} · ${dbm} dBm`, className: 'blue' };
        if (value >= 10) return { label: '较弱', detail: `CSQ ${value} · ${dbm} dBm`, className: 'amber' };
        return { label: '很弱', detail: `CSQ ${value} · ${dbm} dBm`, className: 'red' };
    },

    relativeTime(value) {
        if (!value) return '未知';
        const time = new Date(value).getTime();
        if (!Number.isFinite(time)) return App.formatTime(value);
        const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000));
        if (seconds < 10) return '刚刚';
        if (seconds < 60) return `${seconds} 秒前`;
        if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
        if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`;
        return App.formatTime(value);
    },

    heartbeatAge(value) {
        const time = new Date(value).getTime();
        return Number.isFinite(time) ? Math.max(0, Math.floor((Date.now() - time) / 1000)) : Infinity;
    },

    deviceLabel(device) {
        if (device.name) return device.name;
        if (device.phone_number) return device.phone_number;
        if (device.operator) return `${device.operator}设备`;
        return device.imei || '未知设备';
    },

    renderHealth(devices, sysRes) {
        const offline = devices.filter(d => d.status !== 'online');
        const weak = devices.filter(d => d.status === 'online' && Number(d.csq) >= 0 && Number(d.csq) < 10);
        const stale = devices.filter(d => d.status === 'online' && this.heartbeatAge(d.last_seen) > 95);
        const warnings = [];
        if (offline.length) warnings.push(`${offline.length} 台设备离线`);
        if (weak.length) warnings.push(`${weak.length} 台信号很弱`);
        if (stale.length) warnings.push(`${stale.length} 台心跳延迟`);
        if (Number(sysRes.temperature || 0) >= 75) warnings.push('主机温度偏高');
        if (Number(sysRes.cpu?.percent || 0) >= 85) warnings.push('CPU 占用偏高');
        if (Number(sysRes.memory?.percent || 0) >= 85) warnings.push('内存占用偏高');

        const el = document.getElementById('dash-health');
        if (!el) return;
        if (warnings.length) {
            el.innerHTML = `
                <div class="health-banner warning">
                    <div class="health-banner-icon">⚠️</div>
                    <div><strong>需要关注</strong><span>${warnings.map(this.escapeHtml).join(' · ')}</span></div>
                    <a href="#devices">立即查看</a>
                </div>`;
        } else {
            el.innerHTML = `
                <div class="health-banner healthy">
                    <div class="health-banner-icon">✓</div>
                    <div><strong>运行状态良好</strong><span>${devices.length} 台设备均在线，信号、心跳与主机资源正常</span></div>
                    <time>更新于 ${this.escapeHtml(new Date().toLocaleTimeString('zh-CN', { hour12: false }))}</time>
                </div>`;
        }
    },

    async refresh() {
        try {
            const [devRes, smsRes, smsStats, sysRes, callRes] = await Promise.all([
                App.api('/devices'),
                App.api('/sms?size=4'),
                App.api('/sms/stats'),
                App.api('/system/status'),
                App.api('/calls/stats'),
            ]);

            const devices = devRes.devices || [];
            const onlineCount = devices.filter(d => d.status === 'online').length;
            const offlineCount = Math.max(0, devices.length - onlineCount);
            const todaySms = smsStats.today || { total: 0, incoming: 0, outgoing: 0 };
            const cpuPercent = Number(sysRes.cpu?.percent || 0);
            const memoryPercent = Number(sysRes.memory?.percent || 0);

            document.getElementById('dash-stats').innerHTML = `
                <a class="stat-card stat-card-link" href="#devices">
                    <div class="stat-icon blue">📡</div>
                    <div class="stat-info">
                        <div class="stat-label">在线设备</div>
                        <div class="stat-value">${onlineCount}<small> / ${devices.length}</small></div>
                        <div class="stat-change ${offlineCount ? 'down' : 'up'}">${offlineCount ? `${offlineCount} 台离线需处理` : '全部连接正常'}</div>
                    </div>
                </a>
                <a class="stat-card stat-card-link" href="#sms">
                    <div class="stat-icon green">💬</div>
                    <div class="stat-info">
                        <div class="stat-label">今日短信</div>
                        <div class="stat-value">${todaySms.total || 0}</div>
                        <div class="stat-change">收 ${todaySms.incoming || 0} · 发 ${todaySms.outgoing || 0} · 累计 ${smsRes.total || 0}</div>
                    </div>
                </a>
                <a class="stat-card stat-card-link" href="#calls">
                    <div class="stat-icon purple">📞</div>
                    <div class="stat-info">
                        <div class="stat-label">近 30 天通话</div>
                        <div class="stat-value">${callRes.total || 0}</div>
                        <div class="stat-change">呼入 ${callRes.incoming || 0} · 呼出 ${callRes.outgoing || 0} · 未接 ${callRes.missed || 0}</div>
                    </div>
                </a>
                <a class="stat-card stat-card-link" href="#system">
                    <div class="stat-icon amber">🖥️</div>
                    <div class="stat-info">
                        <div class="stat-label">服务运行</div>
                        <div class="stat-value uptime-value">${this.escapeHtml(sysRes.uptime || '-')}</div>
                        <div class="stat-change">CPU ${cpuPercent}% · 内存 ${memoryPercent}%</div>
                    </div>
                </a>
            `;

            this.renderHealth(devices, sysRes);

            const devEl = document.getElementById('dash-devices');
            if (devices.length === 0) {
                devEl.innerHTML = '<div class="empty-state"><div class="icon">📡</div><p>暂无设备，请检查 USB 连接</p></div>';
            } else {
                const sortedDevices = [...devices].sort((a, b) => Number(b.status === 'online') - Number(a.status === 'online'));
                devEl.innerHTML = sortedDevices.map(d => {
                    const online = d.status === 'online';
                    const signal = this.signalInfo(d.csq, online);
                    const heartbeatAge = this.heartbeatAge(d.last_seen);
                    const heartbeatClass = online && heartbeatAge > 95 ? 'amber' : 'muted';
                    return `
                        <div class="dashboard-device-card ${online ? '' : 'offline'}">
                            <div class="dashboard-device-head">
                                <div class="dashboard-device-title-wrap">
                                    <div class="dashboard-device-title">${this.escapeHtml(this.deviceLabel(d))}</div>
                                    <div class="dashboard-device-imei">IMEI ${this.escapeHtml(d.imei || '-')}</div>
                                </div>
                                <span class="device-status ${online ? 'online' : 'offline'}"><span class="status-dot ${online ? 'online' : 'offline'}"></span>${online ? '在线' : '离线'}</span>
                            </div>
                            <div class="dashboard-device-summary">
                                <div class="dashboard-signal-wrap">
                                    ${App.signalBarsHtml(online ? (d.csq || 0) : 0)}
                                    <div><strong class="signal-${signal.className}">${this.escapeHtml(signal.label)}</strong><span>${this.escapeHtml(signal.detail)}</span></div>
                                </div>
                                <div class="dashboard-device-badges">
                                    <span class="dashboard-badge ${d.data_enabled ? 'green' : 'muted'}">蜂窝数据 ${d.data_enabled ? '开启' : '关闭'}</span>
                                    <span class="dashboard-badge ${d.vowifi_enabled ? 'blue' : 'muted'}">VoWiFi ${d.vowifi_enabled ? '开启' : '关闭'}</span>
                                </div>
                            </div>
                            <div class="dashboard-device-meta">
                                <div><span>本机号码</span><strong>${this.escapeHtml(d.phone_number || '未读取')}</strong></div>
                                <div><span>运营商</span><strong>${this.escapeHtml(d.operator || '未知')}</strong></div>
                                <div><span>控制串口</span><strong>${this.escapeHtml(d.serial_port || '-')}</strong></div>
                                <div class="dashboard-secondary"><span>固件</span><strong>${this.escapeHtml(d.firmware || '-')}</strong></div>
                                <div class="wide dashboard-secondary"><span>ICCID</span><strong>${this.escapeHtml(d.iccid || '未读取')}</strong></div>
                                <div class="wide"><span>最后心跳</span><strong class="text-${heartbeatClass}" title="${this.escapeHtml(App.formatTime(d.last_seen))}">${this.escapeHtml(this.relativeTime(d.last_seen))}</strong></div>
                            </div>
                        </div>`;
                }).join('');
            }

            const smsEl = document.getElementById('dash-sms');
            const messages = smsRes.messages || [];
            if (messages.length === 0) {
                smsEl.innerHTML = '<div class="empty-state"><div class="icon">💬</div><p>暂无短信</p></div>';
            } else {
                smsEl.innerHTML = messages.map(m => {
                    const incoming = m.direction === 'incoming';
                    const ownNumber = m.device_phone || '本机卡号未知';
                    const peerNumber = m.phone || '未知号码';
                    const from = incoming ? peerNumber : ownNumber;
                    const to = incoming ? ownNumber : peerNumber;
                    const statusMap = { received: '已接收', sent: '已提交', queued: '发送中', error: '失败' };
                    const deviceLabel = m.device_name || m.device_phone || (m.imei ? `IMEI ${m.imei}` : '未知设备');
                    return `
                        <div class="dashboard-sms-item ${incoming ? 'incoming' : 'outgoing'}">
                            <div class="dashboard-sms-head">
                                <div><span class="sms-direction ${incoming ? 'incoming' : 'outgoing'}">${incoming ? '📥 接收' : '📤 发送'}</span><span class="dashboard-sms-status">${this.escapeHtml(statusMap[m.status] || m.status || '')}</span></div>
                                <time>${this.escapeHtml(App.formatTime(m.sms_time || m.created_at))}</time>
                            </div>
                            <div class="dashboard-sms-route">
                                <div><span>${incoming ? '发送方' : '本机卡'}</span><strong>${this.escapeHtml(from)}</strong></div>
                                <div class="dashboard-route-arrow">→</div>
                                <div><span>${incoming ? '本机卡' : '接收方'}</span><strong>${this.escapeHtml(to)}</strong></div>
                            </div>
                            <div class="dashboard-sms-content">${this.escapeHtml(m.content || '(空短信)')}</div>
                            <div class="dashboard-sms-device">经由 ${this.escapeHtml(deviceLabel)}</div>
                        </div>`;
                }).join('');
            }

            const diskPercent = Number(sysRes.disk?.percent || 0);
            document.getElementById('dash-system').innerHTML = `
                <div class="dashboard-system-grid">
                    <div class="dashboard-system-metric">
                        <div class="metric-head"><span>CPU</span><strong>${cpuPercent}%</strong></div>
                        <div class="progress-bar"><div class="progress-fill ${cpuPercent > 80 ? 'red' : cpuPercent > 50 ? 'amber' : 'blue'}" style="width:${Math.min(100, cpuPercent)}%"></div></div>
                        <small>${sysRes.cpu?.count || '-'} 核 · ${sysRes.cpu?.freq?.current ? Math.round(sysRes.cpu.freq.current) + ' MHz' : '频率未知'}</small>
                    </div>
                    <div class="dashboard-system-metric">
                        <div class="metric-head"><span>内存</span><strong>${memoryPercent}%</strong></div>
                        <div class="progress-bar"><div class="progress-fill ${memoryPercent > 80 ? 'red' : 'green'}" style="width:${Math.min(100, memoryPercent)}%"></div></div>
                        <small>${App.formatBytes(sysRes.memory?.used || 0)} / ${App.formatBytes(sysRes.memory?.total || 0)}</small>
                    </div>
                    <div class="dashboard-system-metric">
                        <div class="metric-head"><span>磁盘</span><strong>${diskPercent}%</strong></div>
                        <div class="progress-bar"><div class="progress-fill ${diskPercent > 90 ? 'red' : 'amber'}" style="width:${Math.min(100, diskPercent)}%"></div></div>
                        <small>可用 ${App.formatBytes(sysRes.disk?.free || 0)}</small>
                    </div>
                    <div class="dashboard-system-metric compact"><span>温度</span><strong>${sysRes.temperature ? Number(sysRes.temperature).toFixed(1) + '°C' : 'N/A'}</strong><small>${sysRes.temperature > 75 ? '温度偏高' : '运行正常'}</small></div>
                    <div class="dashboard-system-metric compact"><span>累计网络流量</span><strong>↓ ${App.formatBytes(sysRes.network?.bytes_recv || 0)}</strong><small>↑ ${App.formatBytes(sysRes.network?.bytes_sent || 0)}</small></div>
                    <div class="dashboard-system-metric compact"><span>主机环境</span><strong>${this.escapeHtml(sysRes.platform?.node || '-')}</strong><small>${this.escapeHtml(sysRes.platform?.machine || '-')} · Python ${this.escapeHtml(sysRes.platform?.python || '-')}</small></div>
                </div>`;
        } catch (err) {
            console.error('Dashboard 加载失败:', err);
            const healthEl = document.getElementById('dash-health');
            if (healthEl) healthEl.innerHTML = '<div class="health-banner warning"><div class="health-banner-icon">!</div><div><strong>数据加载失败</strong><span>请检查服务状态或刷新页面</span></div></div>';
        }
    }
};
