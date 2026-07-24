/**
 * 设备管理视图
 */
Views.devices = {
    async render(container) {
        container.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px">
                <h2 style="font-size:1.1rem;color:var(--text-heading)">已连接设备</h2>
                <button class="btn" onclick="Views.devices.refreshAll()">🔄 刷新全部</button>
            </div>
            <div class="device-grid" id="device-grid">
                <div class="empty-state"><p>加载中...</p></div>
            </div>
        `;
        await this.refresh();
    },

    async refresh() {
        try {
            const res = await App.api('/devices');
            const devices = res.devices || [];
            const grid = document.getElementById('device-grid');

            if (devices.length === 0) {
                grid.innerHTML = `
                    <div class="empty-state" style="grid-column:1/-1">
                        <div class="icon">📡</div>
                        <h4>暂无设备</h4>
                        <p>请将 Air780EPV 通过 USB 连接到服务器</p>
                    </div>`;
                return;
            }

            grid.innerHTML = devices.map(d => `
                <div class="device-card" onclick="Views.devices.showDetail('${d.imei}')">
                    <div class="device-card-header">
                        <div class="device-name">${d.name || d.imei || '未命名设备'}</div>
                        <div class="device-status ${d.status || 'offline'}">
                            <span class="status-dot ${d.status || 'offline'}"></span>
                            ${d.status === 'online' ? '在线' : d.status === 'error' ? '异常' : '离线'}
                        </div>
                    </div>
                    <div class="device-meta">
                        <div class="device-meta-item">
                            <span class="device-meta-label">本机号码</span>
                            <span class="device-meta-value" style="font-weight:600;color:var(--color-primary)">${d.phone_number || '-'}</span>
                        </div>
                        <div class="device-meta-item">
                            <span class="device-meta-label">IMEI</span>
                            <span class="device-meta-value">${d.imei || '-'}</span>
                        </div>
                        <div class="device-meta-item">
                            <span class="device-meta-label">信号强度</span>
                            <span class="device-meta-value">${App.signalBarsHtml(d.csq || 0)} CSQ ${d.csq || 0}</span>
                        </div>
                        <div class="device-meta-item">
                            <span class="device-meta-label">ICCID</span>
                            <span class="device-meta-value">${d.iccid || '-'}</span>
                        </div>
                        <div class="device-meta-item">
                            <span class="device-meta-label">运营商</span>
                            <span class="device-meta-value">${d.operator || '-'}</span>
                        </div>
                        <div class="device-meta-item">
                            <span class="device-meta-label">串口</span>
                            <span class="device-meta-value">${d.serial_port || '-'}</span>
                        </div>
                        <div class="device-meta-item">
                            <span class="device-meta-label">最后活跃</span>
                            <span class="device-meta-value">${App.formatTime(d.last_seen)}</span>
                        </div>
                    </div>
                </div>
            `).join('');

        } catch (err) {
            console.error('设备列表加载失败:', err);
        }
    },

    async refreshAll() {
        try {
            const res = await App.api('/devices');
            for (const d of (res.devices || [])) {
                if (d.imei) {
                    await App.api(`/devices/${d.imei}/refresh`, { method: 'POST' }).catch(() => {});
                }
            }
            App.showToast('info', '✅ 已请求全部设备刷新', '');
            setTimeout(() => this.refresh(), 2000);
        } catch (err) {
            App.showToast('error', '刷新失败', err.message);
        }
    },

    async showDetail(imei) {
        try {
            const d = await App.api(`/devices/${imei}`);
            const bodyHtml = `
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px">
                    <div class="form-group" style="margin:0">
                        <label class="form-label">设备名称</label>
                        <input class="form-input" id="dev-name-input" value="${d.name || ''}" placeholder="为设备设置一个名称">
                    </div>
                    <div class="form-group" style="margin:0">
                        <label class="form-label">本机手机号</label>
                        <input class="form-input" id="dev-phone-input" value="${d.phone_number || ''}" placeholder="输入或修改本机手机号">
                    </div>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;font-size:0.85rem">
                    <div><span style="color:var(--text-muted)">IMEI:</span> ${d.imei}</div>
                    <div><span style="color:var(--text-muted)">状态:</span> <span class="tag tag-${d.status === 'online' ? 'green' : 'red'}">${d.status}</span></div>
                    <div><span style="color:var(--text-muted)">本机号码:</span> <strong style="color:var(--color-primary)">${d.phone_number || '-'}</strong></div>
                    <div><span style="color:var(--text-muted)">ICCID:</span> ${d.iccid || '-'}</div>
                    <div><span style="color:var(--text-muted)">IMSI:</span> ${d.imsi || '-'}</div>
                    <div><span style="color:var(--text-muted)">运营商:</span> ${d.operator || '-'}</div>
                    <div><span style="color:var(--text-muted)">信号:</span> CSQ ${d.csq || 0}</div>
                    <div><span style="color:var(--text-muted)">固件:</span> ${d.firmware || '-'}</div>
                    <div><span style="color:var(--text-muted)">串口:</span> ${d.serial_port || '-'}</div>
                    <div><span style="color:var(--text-muted)">短信数:</span> ${d.sms_count || 0}</div>
                    <div><span style="color:var(--text-muted)">通话数:</span> ${d.call_count || 0}</div>
                </div>
            `;
            const footerHtml = `
                <button class="btn btn-danger btn-sm" onclick="Views.devices.deleteDevice('${imei}')">删除设备</button>
                <button class="btn btn-sm" onclick="App.closeModal()">取消</button>
                <button class="btn btn-primary btn-sm" onclick="Views.devices.saveName('${imei}')">保存</button>
            `;
            App.openModal(`设备详情 — ${d.name || imei}`, bodyHtml, footerHtml);
        } catch (err) {
            App.showToast('error', '获取设备详情失败', err.message);
        }
    },

    async saveName(imei) {
        const name = document.getElementById('dev-name-input')?.value || '';
        const phone_number = document.getElementById('dev-phone-input')?.value || '';
        try {
            await App.api(`/devices/${imei}`, {
                method: 'PUT',
                body: JSON.stringify({ name, phone_number }),
            });
            App.showToast('info', '✅ 设备信息已更新', '');
            App.closeModal();
            this.refresh();
        } catch (err) {
            App.showToast('error', '保存失败', err.message);
        }
    },

    async deleteDevice(imei) {
        if (!confirm('确定要删除此设备记录吗？')) return;
        try {
            await App.api(`/devices/${imei}`, { method: 'DELETE' });
            App.closeModal();
            this.refresh();
        } catch (err) {
            App.showToast('error', '删除失败', err.message);
        }
    },
};
