/**
 * 设备管理视图
 */
Views.devices = {
    escapeHtml(value) {
        return String(value ?? '').replace(/[&<>'"]/g, ch => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
        })[ch]);
    },

    isDataEnabled(device) {
        return device.data_enabled !== false && device.data_enabled !== 0;
    },

    relativeTime(value) {
        if (!value) return '未知';
        const time = new Date(value).getTime();
        if (!Number.isFinite(time)) return App.formatTime(value);
        const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000));
        if (seconds < 10) return '刚刚';
        if (seconds < 60) return `${seconds} 秒前`;
        if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
        return App.formatTime(value);
    },

    signalInfo(csq, online = true) {
        if (!online) return { label: '离线', detail: '无实时信号', tone: 'muted' };
        const value = Number(csq);
        if (!Number.isFinite(value) || value < 0 || value === 99) return { label: '未知', detail: 'CSQ -', tone: 'muted' };
        const dbm = -113 + 2 * value;
        if (value >= 20) return { label: '良好', detail: `CSQ ${value} · ${dbm} dBm`, tone: 'green' };
        if (value >= 15) return { label: '一般', detail: `CSQ ${value} · ${dbm} dBm`, tone: 'blue' };
        if (value >= 10) return { label: '较弱', detail: `CSQ ${value} · ${dbm} dBm`, tone: 'amber' };
        return { label: '很弱', detail: `CSQ ${value} · ${dbm} dBm`, tone: 'red' };
    },

    async render(container) {
        container.innerHTML = `
            <div class="section-toolbar">
                <div class="section-intro">
                    <h2>设备运行状态</h2>
                    <p>查看每张 SIM 卡的连接、信号、心跳与控制串口</p>
                </div>
                <button class="btn" onclick="Views.devices.refreshAll()">🔄 刷新全部</button>
            </div>
            <div class="device-overview" id="device-overview"></div>
            <div class="device-grid device-grid-v2" id="device-grid"><div class="empty-state"><p>加载中...</p></div></div>
        `;
        await this.refresh();
    },

    renderOverview(devices) {
        const online = devices.filter(d => d.status === 'online').length;
        const offline = devices.length - online;
        const weak = devices.filter(d => d.status === 'online' && Number(d.csq) >= 0 && Number(d.csq) < 10).length;
        const el = document.getElementById('device-overview');
        if (!el) return;
        el.innerHTML = `
            <div class="device-overview-item"><span>设备总数</span><strong>${devices.length}</strong></div>
            <div class="device-overview-item healthy"><span>在线</span><strong>${online}</strong></div>
            <div class="device-overview-item ${offline ? 'danger' : ''}"><span>离线</span><strong>${offline}</strong></div>
            <div class="device-overview-item ${weak ? 'warning' : ''}"><span>弱信号</span><strong>${weak}</strong></div>`;
    },

    async refresh() {
        try {
            const res = await App.api('/devices');
            const devices = res.devices || [];
            const grid = document.getElementById('device-grid');
            this.renderOverview(devices);

            if (devices.length === 0) {
                grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><div class="icon">📡</div><h4>暂无设备</h4><p>请检查模组 USB 供电与连接</p></div>`;
                return;
            }

            const sorted = [...devices].sort((a, b) => Number(b.status === 'online') - Number(a.status === 'online'));
            grid.innerHTML = sorted.map(d => {
                const online = d.status === 'online';
                const dataEnabled = this.isDataEnabled(d);
                const signal = this.signalInfo(d.csq, online);
                const name = d.name || d.phone_number || d.imei || '未命名设备';
                const weakClass = online && Number(d.csq) < 10 ? 'warning' : '';
                return `
                    <article class="device-card device-card-v2 ${online ? 'online' : 'offline'} ${weakClass}">
                        <div class="device-card-header">
                            <div class="device-card-identity">
                                <div class="device-name">${this.escapeHtml(name)}</div>
                                <div class="device-card-subtitle">${this.escapeHtml(d.operator || '未知运营商')} · ${this.escapeHtml(d.serial_port || '无控制串口')}</div>
                            </div>
                            <div class="device-status ${online ? 'online' : 'offline'}"><span class="status-dot ${online ? 'online' : 'offline'}"></span>${online ? '在线' : '离线'}</div>
                        </div>

                        <div class="device-health-row">
                            <div class="device-signal-block">
                                ${App.signalBarsHtml(online ? (d.csq || 0) : 0)}
                                <div><strong class="signal-${signal.tone}">${this.escapeHtml(signal.label)}</strong><span>${this.escapeHtml(signal.detail)}</span></div>
                            </div>
                            <div class="device-heartbeat"><span>最后心跳</span><strong>${this.escapeHtml(this.relativeTime(d.last_seen))}</strong></div>
                        </div>

                        <div class="device-meta device-meta-v2">
                            <div class="device-meta-item"><span class="device-meta-label">本机号码</span><span class="device-meta-value primary">${this.escapeHtml(d.phone_number || '未读取')}</span></div>
                            <div class="device-meta-item"><span class="device-meta-label">固件</span><span class="device-meta-value">${this.escapeHtml(d.firmware || '-')}</span></div>
                            <div class="device-meta-item"><span class="device-meta-label">IMEI</span><span class="device-meta-value">${this.escapeHtml(d.imei || '-')}</span></div>
                            <div class="device-meta-item"><span class="device-meta-label">ICCID</span><span class="device-meta-value">${this.escapeHtml(d.iccid || '未读取')}</span></div>
                        </div>

                        <div class="device-feature-row">
                            <span class="dashboard-badge ${dataEnabled ? 'green' : 'muted'}">蜂窝数据 ${dataEnabled ? '开启' : '关闭'}</span>
                            <span class="dashboard-badge ${d.vowifi_enabled ? 'blue' : 'muted'}">VoWiFi ${d.vowifi_enabled ? '开启' : '关闭'}</span>
                        </div>

                        <div class="device-card-actions">
                            <button class="btn btn-sm" onclick="Views.devices.showDetail('${this.escapeHtml(d.imei)}')">查看详情</button>
                            <button class="btn btn-sm ${dataEnabled ? 'btn-danger-soft' : 'btn-primary-soft'}" onclick="Views.devices.toggleData('${this.escapeHtml(d.imei)}', ${dataEnabled})">${dataEnabled ? '断开上网' : '开启上网'}</button>
                            <button class="btn btn-sm ${d.vowifi_enabled ? 'btn-danger-soft' : 'btn-primary-soft'}" onclick="Views.devices.toggleVowifi('${this.escapeHtml(d.imei)}', ${!!d.vowifi_enabled})">${d.vowifi_enabled ? '关闭 VoWiFi' : '开启 VoWiFi'}</button>
                        </div>
                    </article>`;
            }).join('');
        } catch (err) {
            console.error('设备列表加载失败:', err);
            const grid = document.getElementById('device-grid');
            if (grid) grid.innerHTML = '<div class="empty-state"><h4>设备数据加载失败</h4><p>请稍后重试</p></div>';
        }
    },

    async refreshAll() {
        try {
            const res = await App.api('/devices');
            await Promise.all((res.devices || []).filter(d => d.imei).map(d =>
                App.api(`/devices/${d.imei}/refresh`, { method: 'POST' }).catch(() => null)
            ));
            App.showToast('info', '已请求全部设备刷新', '状态会在数秒内更新');
            setTimeout(() => this.refresh(), 1800);
        } catch (err) {
            App.showToast('error', '刷新失败', err.message);
        }
    },

    async showDetail(imei) {
        try {
            const d = await App.api(`/devices/${imei}`);
            const dataEnabled = this.isDataEnabled(d);
            const signal = this.signalInfo(d.csq, d.status === 'online');
            const bodyHtml = `
                <div class="device-detail-hero">
                    <div><span>当前状态</span><strong class="text-${d.status === 'online' ? 'green' : 'red'}">${d.status === 'online' ? '● 在线' : '● 离线'}</strong></div>
                    <div><span>信号质量</span><strong class="signal-${signal.tone}">${this.escapeHtml(signal.label)} · ${this.escapeHtml(signal.detail)}</strong></div>
                    <div><span>最后心跳</span><strong>${this.escapeHtml(this.relativeTime(d.last_seen))}</strong></div>
                </div>
                <div class="device-edit-grid">
                    <div class="form-group"><label class="form-label">设备名称</label><input class="form-input" id="dev-name-input" value="${this.escapeHtml(d.name || '')}" placeholder="例如：电信主卡"></div>
                    <div class="form-group"><label class="form-label">本机手机号</label><input class="form-input" id="dev-phone-input" value="${this.escapeHtml(d.phone_number || '')}" placeholder="输入或修改本机手机号"></div>
                </div>
                <div class="device-detail-grid">
                    <div><span>IMEI</span><strong>${this.escapeHtml(d.imei || '-')}</strong></div>
                    <div><span>IMSI</span><strong>${this.escapeHtml(d.imsi || '-')}</strong></div>
                    <div><span>ICCID</span><strong>${this.escapeHtml(d.iccid || '-')}</strong></div>
                    <div><span>运营商</span><strong>${this.escapeHtml(d.operator || '-')}</strong></div>
                    <div><span>控制串口</span><strong>${this.escapeHtml(d.serial_port || d.port || '-')}</strong></div>
                    <div><span>固件版本</span><strong>${this.escapeHtml(d.firmware || '-')}</strong></div>
                    <div><span>短信记录</span><strong>${Number(d.sms_count || 0)} 条</strong></div>
                    <div><span>来电记录</span><strong>${Number(d.call_count || 0)} 条</strong></div>
                </div>
                <div class="device-detail-actions">
                    <button class="btn btn-sm ${dataEnabled ? 'btn-danger-soft' : 'btn-primary-soft'}" onclick="Views.devices.toggleData('${this.escapeHtml(d.imei)}', ${dataEnabled})">${dataEnabled ? '断开蜂窝上网' : '开启蜂窝上网'}</button>
                    <button class="btn btn-sm ${d.vowifi_enabled ? 'btn-danger-soft' : 'btn-primary-soft'}" onclick="Views.devices.toggleVowifi('${this.escapeHtml(d.imei)}', ${!!d.vowifi_enabled})">${d.vowifi_enabled ? '关闭 VoWiFi' : '开启 VoWiFi'}</button>
                </div>`;
            const footerHtml = `
                <button class="btn btn-danger btn-sm" onclick="Views.devices.deleteDevice('${this.escapeHtml(imei)}')">删除记录</button>
                <button class="btn btn-sm" onclick="App.closeModal()">取消</button>
                <button class="btn btn-primary btn-sm" onclick="Views.devices.saveName('${this.escapeHtml(imei)}')">保存信息</button>`;
            App.openModal(`设备详情 · ${this.escapeHtml(d.name || d.phone_number || imei)}`, bodyHtml, footerHtml);
        } catch (err) {
            App.showToast('error', '获取设备详情失败', err.message);
        }
    },

    async saveName(imei) {
        const name = document.getElementById('dev-name-input')?.value || '';
        const phone_number = document.getElementById('dev-phone-input')?.value || '';
        try {
            await App.api(`/devices/${imei}`, { method: 'PUT', body: JSON.stringify({ name, phone_number }) });
            App.showToast('info', '设备信息已更新', '');
            App.closeModal();
            this.refresh();
        } catch (err) {
            App.showToast('error', '保存失败', err.message);
        }
    },

    async toggleData(imei, currentStatus) {
        const enable = !currentStatus;
        try {
            await App.api(`/devices/${imei}/data_ctrl`, { method: 'POST', body: JSON.stringify({ enable }) });
            App.showToast('info', `已${enable ? '开启' : '关闭'}蜂窝上网`, '');
            App.closeModal();
            this.refresh();
        } catch (err) {
            App.showToast('error', '控制上网失败', err.message);
        }
    },

    async toggleVowifi(imei, currentStatus) {
        const enable = !currentStatus;
        try {
            await App.api(`/devices/${imei}/vowifi_ctrl`, { method: 'POST', body: JSON.stringify({ enable }) });
            App.showToast('info', `已${enable ? '开启' : '关闭'} VoWiFi`, '');
            App.closeModal();
            this.refresh();
        } catch (err) {
            App.showToast('error', '控制 VoWiFi 失败', err.message);
        }
    },

    async deleteDevice(imei) {
        if (!confirm('确定删除此设备记录吗？在线设备重新上报后仍会自动注册。')) return;
        try {
            await App.api(`/devices/${imei}`, { method: 'DELETE' });
            App.closeModal();
            this.refresh();
        } catch (err) {
            App.showToast('error', '删除失败', err.message);
        }
    },
};
