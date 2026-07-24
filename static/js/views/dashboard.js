/**
 * 首页概览视图
 */
Views.dashboard = {
    async render(container) {
        container.innerHTML = `
            <div class="stats-grid" id="dash-stats"></div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:24px" id="dash-cols">
                <div class="card">
                    <div class="card-header"><h3>📡 在线设备</h3></div>
                    <div class="card-body" id="dash-devices"><div class="empty-state"><p>加载中...</p></div></div>
                </div>
                <div class="card">
                    <div class="card-header"><h3>💬 最近短信</h3></div>
                    <div class="card-body" id="dash-sms"><div class="empty-state"><p>加载中...</p></div></div>
                </div>
            </div>
            <div class="card">
                <div class="card-header"><h3>🖥️ 服务器状态</h3></div>
                <div class="card-body" id="dash-system"></div>
            </div>
        `;
        await this.refresh();
    },

    async refresh() {
        try {
            const [devRes, smsRes, sysRes, callRes] = await Promise.all([
                App.api('/devices'),
                App.api('/sms?size=5'),
                App.api('/system/status'),
                App.api('/calls/stats'),
            ]);

            const devices = devRes.devices || [];
            const onlineCount = devices.filter(d => d.status === 'online').length;

            // 统计卡片
            document.getElementById('dash-stats').innerHTML = `
                <div class="stat-card">
                    <div class="stat-icon blue">📡</div>
                    <div class="stat-info">
                        <div class="stat-label">设备总数</div>
                        <div class="stat-value">${devices.length}</div>
                        <div class="stat-change up">${onlineCount} 在线</div>
                    </div>
                </div>
                <div class="stat-card">
                    <div class="stat-icon green">💬</div>
                    <div class="stat-info">
                        <div class="stat-label">短信总数</div>
                        <div class="stat-value">${smsRes.total || 0}</div>
                    </div>
                </div>
                <div class="stat-card">
                    <div class="stat-icon purple">📞</div>
                    <div class="stat-info">
                        <div class="stat-label">通话记录</div>
                        <div class="stat-value">${callRes.total || 0}</div>
                    </div>
                </div>
                <div class="stat-card">
                    <div class="stat-icon amber">🖥️</div>
                    <div class="stat-info">
                        <div class="stat-label">服务器运行</div>
                        <div class="stat-value">${sysRes.uptime || '-'}</div>
                        <div class="stat-change">CPU ${sysRes.cpu?.percent || 0}%</div>
                    </div>
                </div>
            `;

            // 设备列表
            const devEl = document.getElementById('dash-devices');
            if (devices.length === 0) {
                devEl.innerHTML = '<div class="empty-state"><div class="icon">📡</div><p>暂无设备连接</p></div>';
            } else {
                devEl.innerHTML = devices.map(d => `
                    <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--border-color)">
                        <div>
                            <div style="font-weight:600;color:var(--text-heading)">${d.name || d.imei || '未知设备'}</div>
                            <div style="font-size:0.75rem;color:var(--text-muted)">${d.serial_port || ''} · ${d.operator || ''}</div>
                        </div>
                        <div style="display:flex;align-items:center;gap:10px">
                            ${App.signalBarsHtml(d.csq || 0)}
                            <span class="device-status ${d.status || 'offline'}">
                                <span class="status-dot ${d.status || 'offline'}"></span>
                                ${d.status === 'online' ? '在线' : '离线'}
                            </span>
                        </div>
                    </div>
                `).join('');
            }

            // 最近短信
            const smsEl = document.getElementById('dash-sms');
            const messages = smsRes.messages || [];
            if (messages.length === 0) {
                smsEl.innerHTML = '<div class="empty-state"><div class="icon">💬</div><p>暂无短信</p></div>';
            } else {
                smsEl.innerHTML = messages.map(m => `
                    <div style="padding:10px 0;border-bottom:1px solid var(--border-color)">
                        <div style="display:flex;justify-content:space-between;margin-bottom:4px">
                            <span style="font-weight:500;color:var(--text-heading)">${m.phone}</span>
                            <span style="font-size:0.7rem;color:var(--text-muted)">${App.formatTime(m.sms_time || m.created_at)}</span>
                        </div>
                        <div style="font-size:0.8rem;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${m.content || ''}</div>
                    </div>
                `).join('');
            }

            // 服务器状态
            const sysEl = document.getElementById('dash-system');
            sysEl.innerHTML = `
                <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:16px">
                    <div>
                        <div style="font-size:0.75rem;color:var(--text-muted);margin-bottom:8px">CPU</div>
                        <div class="progress-bar"><div class="progress-fill ${sysRes.cpu.percent > 80 ? 'red' : sysRes.cpu.percent > 50 ? 'amber' : 'blue'}" style="width:${sysRes.cpu.percent}%"></div></div>
                        <div style="font-size:0.8rem;margin-top:4px;color:var(--text-secondary)">${sysRes.cpu.percent}%</div>
                    </div>
                    <div>
                        <div style="font-size:0.75rem;color:var(--text-muted);margin-bottom:8px">内存</div>
                        <div class="progress-bar"><div class="progress-fill ${sysRes.memory.percent > 80 ? 'red' : 'green'}" style="width:${sysRes.memory.percent}%"></div></div>
                        <div style="font-size:0.8rem;margin-top:4px;color:var(--text-secondary)">${sysRes.memory.percent}% (${App.formatBytes(sysRes.memory.used)} / ${App.formatBytes(sysRes.memory.total)})</div>
                    </div>
                    <div>
                        <div style="font-size:0.75rem;color:var(--text-muted);margin-bottom:8px">磁盘</div>
                        <div class="progress-bar"><div class="progress-fill ${sysRes.disk.percent > 90 ? 'red' : 'amber'}" style="width:${sysRes.disk.percent}%"></div></div>
                        <div style="font-size:0.8rem;margin-top:4px;color:var(--text-secondary)">${sysRes.disk.percent}%</div>
                    </div>
                    <div>
                        <div style="font-size:0.75rem;color:var(--text-muted);margin-bottom:8px">温度</div>
                        <div style="font-size:1.3rem;font-weight:700;color:var(--text-heading)">${sysRes.temperature ? sysRes.temperature.toFixed(1) + '°C' : 'N/A'}</div>
                    </div>
                </div>
            `;
        } catch (err) {
            console.error('Dashboard 加载失败:', err);
        }
    }
};
