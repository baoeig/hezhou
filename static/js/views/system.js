/**
 * 系统监控视图
 */
Views.system = {
    async render(container) {
        container.innerHTML = `
            <div class="monitor-grid" id="sys-monitors"></div>
            <div style="margin-top:16px" class="card">
                <div class="card-header"><h3>🌐 网络接口</h3></div>
                <div class="card-body" id="sys-network"></div>
            </div>
            <div style="margin-top:16px" class="card">
                <div class="card-header"><h3>📋 系统信息</h3></div>
                <div class="card-body" id="sys-info"></div>
            </div>
        `;
        await this.refresh();
    },

    async refresh() {
        try {
            const [status, network] = await Promise.all([
                App.api('/system/status'),
                App.api('/system/network'),
            ]);

            // 监控仪表盘
            const monitors = document.getElementById('sys-monitors');
            if (monitors) {
                monitors.innerHTML = `
                    <div class="card">
                        <div class="card-body" style="text-align:center">
                            ${this.gaugeHtml('CPU', status.cpu.percent, status.cpu.percent > 80 ? '#ef4444' : status.cpu.percent > 50 ? '#f59e0b' : '#3b82f6')}
                            <div style="font-size:0.75rem;color:var(--text-muted)">${status.cpu.count} 核心</div>
                        </div>
                    </div>
                    <div class="card">
                        <div class="card-body" style="text-align:center">
                            ${this.gaugeHtml('内存', status.memory.percent, status.memory.percent > 80 ? '#ef4444' : '#10b981')}
                            <div style="font-size:0.75rem;color:var(--text-muted)">${App.formatBytes(status.memory.used)} / ${App.formatBytes(status.memory.total)}</div>
                        </div>
                    </div>
                    <div class="card">
                        <div class="card-body" style="text-align:center">
                            ${this.gaugeHtml('磁盘', status.disk.percent, status.disk.percent > 90 ? '#ef4444' : '#f59e0b')}
                            <div style="font-size:0.75rem;color:var(--text-muted)">${App.formatBytes(status.disk.used)} / ${App.formatBytes(status.disk.total)}</div>
                        </div>
                    </div>
                    <div class="card">
                        <div class="card-body" style="text-align:center">
                            <div style="font-size:2rem;margin-bottom:8px">${status.temperature ? status.temperature.toFixed(1) + '°C' : '—'}</div>
                            <div style="font-size:0.85rem;color:var(--text-secondary);font-weight:600">温度</div>
                            <div style="margin-top:16px;font-size:0.8rem;color:var(--text-muted)">
                                运行时间: ${status.uptime}
                            </div>
                        </div>
                    </div>
                `;
            }

            // 网络信息
            const netEl = document.getElementById('sys-network');
            if (netEl) {
                const ifaces = Object.entries(network);
                netEl.innerHTML = `
                    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px">
                        ${ifaces.map(([name, info]) => `
                            <div style="padding:12px;border:1px solid var(--border-color);border-radius:var(--radius-sm)">
                                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
                                    <span style="font-weight:600;color:var(--text-heading)">${name}</span>
                                    <span class="tag ${info.is_up ? 'tag-green' : 'tag-red'}">${info.is_up ? 'UP' : 'DOWN'}</span>
                                </div>
                                ${info.addresses.map(a =>
                                    `<div style="font-size:0.75rem;color:var(--text-muted)">${a.address}</div>`
                                ).join('')}
                            </div>
                        `).join('')}
                    </div>
                    <div style="margin-top:16px;font-size:0.8rem;color:var(--text-secondary)">
                        📤 发送: ${App.formatBytes(status.network.bytes_sent)} ·
                        📥 接收: ${App.formatBytes(status.network.bytes_recv)}
                    </div>
                `;
            }

            // 系统信息
            const infoEl = document.getElementById('sys-info');
            if (infoEl) {
                infoEl.innerHTML = `
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;font-size:0.85rem">
                        <div><span style="color:var(--text-muted)">系统:</span> ${status.platform.system}</div>
                        <div><span style="color:var(--text-muted)">架构:</span> ${status.platform.machine}</div>
                        <div><span style="color:var(--text-muted)">主机名:</span> ${status.platform.node}</div>
                        <div><span style="color:var(--text-muted)">Python:</span> ${status.platform.python}</div>
                        <div><span style="color:var(--text-muted)">当前时间:</span> ${App.formatTime(status.time)}</div>
                        <div><span style="color:var(--text-muted)">运行时间:</span> ${status.uptime}</div>
                    </div>
                `;
            }
        } catch (err) {
            console.error('系统状态加载失败:', err);
        }
    },

    gaugeHtml(label, percent, color) {
        const r = 42;
        const circumference = 2 * Math.PI * r;
        const offset = circumference * (1 - percent / 100);
        return `
            <div class="gauge">
                <svg viewBox="0 0 100 100">
                    <circle class="bg" cx="50" cy="50" r="${r}" />
                    <circle class="fill" cx="50" cy="50" r="${r}"
                        stroke="${color}"
                        stroke-dasharray="${circumference}"
                        stroke-dashoffset="${offset}" />
                </svg>
                <div class="value">${Math.round(percent)}%</div>
            </div>
            <div style="font-size:0.85rem;color:var(--text-secondary);font-weight:600">${label}</div>
        `;
    },
};
