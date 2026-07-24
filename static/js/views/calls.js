/**
 * 来电记录视图
 */
Views.calls = {
    page: 1,

    async render(container) {
        container.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
                <div style="display:flex;gap:8px">
                    <select class="form-select" style="width:120px" id="call-dir-filter" onchange="Views.calls.onFilter(this.value)">
                        <option value="">全部类型</option>
                        <option value="incoming">呼入</option>
                        <option value="outgoing">呼出</option>
                        <option value="missed">未接</option>
                    </select>
                </div>
                <button class="btn btn-primary" onclick="Views.calls.openDialModal()">📞 拨号</button>
            </div>
            <div id="call-stats" class="stats-grid" style="margin-bottom:16px"></div>
            <div class="card">
                <div class="card-body" style="padding:0">
                    <div class="table-container">
                        <table>
                            <thead>
                                <tr>
                                    <th>类型</th>
                                    <th>号码</th>
                                    <th>设备</th>
                                    <th>时长</th>
                                    <th>时间</th>
                                    <th>操作</th>
                                </tr>
                            </thead>
                            <tbody id="call-tbody">
                                <tr><td colspan="6" style="text-align:center;padding:40px;color:var(--text-muted)">加载中...</td></tr>
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
            <div class="pagination" id="call-pagination"></div>
        `;
        await this.refreshStats();
        await this.refresh();
    },

    async refreshStats() {
        try {
            const stats = await App.api('/calls/stats');
            document.getElementById('call-stats').innerHTML = `
                <div class="stat-card">
                    <div class="stat-icon blue">📞</div>
                    <div class="stat-info"><div class="stat-label">总通话</div><div class="stat-value">${stats.total}</div></div>
                </div>
                <div class="stat-card">
                    <div class="stat-icon green">📥</div>
                    <div class="stat-info"><div class="stat-label">呼入</div><div class="stat-value">${stats.incoming}</div></div>
                </div>
                <div class="stat-card">
                    <div class="stat-icon purple">📤</div>
                    <div class="stat-info"><div class="stat-label">呼出</div><div class="stat-value">${stats.outgoing}</div></div>
                </div>
                <div class="stat-card">
                    <div class="stat-icon red">📵</div>
                    <div class="stat-info"><div class="stat-label">未接</div><div class="stat-value">${stats.missed}</div></div>
                </div>
            `;
        } catch (err) { console.error(err); }
    },

    async refresh() {
        try {
            const dir = document.getElementById('call-dir-filter')?.value || '';
            const params = new URLSearchParams({ page: this.page, size: 20, direction: dir });
            const res = await App.api(`/calls?${params}`);
            const calls = res.calls || [];
            const tbody = document.getElementById('call-tbody');

            if (calls.length === 0) {
                tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:40px;color:var(--text-muted)">暂无通话记录</td></tr>';
            } else {
                const dirIcons = { incoming: '📥 呼入', outgoing: '📤 呼出', missed: '📵 未接' };
                const dirTags = { incoming: 'tag-blue', outgoing: 'tag-green', missed: 'tag-red' };
                tbody.innerHTML = calls.map(c => `
                    <tr>
                        <td><span class="tag ${dirTags[c.direction] || ''}">${dirIcons[c.direction] || c.direction}</span></td>
                        <td style="font-family:'JetBrains Mono',monospace;font-size:0.8rem">${c.phone}</td>
                        <td style="font-size:0.75rem;color:var(--text-muted)">${c.device_name || c.imei || '-'}</td>
                        <td>${c.duration ? c.duration + 's' : '-'}</td>
                        <td style="font-size:0.8rem">${App.formatTime(c.call_time || c.created_at)}</td>
                        <td><button class="btn btn-sm btn-icon" title="删除" onclick="Views.calls.deleteCall(${c.id})">🗑️</button></td>
                    </tr>
                `).join('');
            }
        } catch (err) {
            console.error('来电列表加载失败:', err);
        }
    },

    onFilter() { this.page = 1; this.refresh(); },

    openDialModal() {
        App.openModal('拨号', `
            <div class="form-group">
                <label class="form-label">选择设备</label>
                <select class="form-select" id="dial-device"><option>加载中...</option></select>
            </div>
            <div class="form-group">
                <label class="form-label">目标号码</label>
                <input class="form-input" id="dial-phone" placeholder="输入电话号码">
            </div>
        `, `
            <button class="btn" onclick="App.closeModal()">取消</button>
            <button class="btn btn-primary" onclick="Views.calls.doDial()">📞 拨打</button>
        `);

        App.api('/devices').then(res => {
            const sel = document.getElementById('dial-device');
            const devices = (res.devices || []).filter(d => d.status === 'online');
            sel.innerHTML = devices.length === 0
                ? '<option value="">无在线设备</option>'
                : devices.map(d => `<option value="${d.imei}">${d.name || d.imei}</option>`).join('');
        });
    },

    async doDial() {
        const imei = document.getElementById('dial-device')?.value;
        const phone = document.getElementById('dial-phone')?.value?.trim();
        if (!imei || !phone) return App.showToast('warning', '请选择设备和输入号码', '');

        try {
            await App.api('/calls/dial', { method: 'POST', body: JSON.stringify({ imei, phone }) });
            App.showToast('call', '📞 正在拨打', phone);
            App.closeModal();
        } catch (err) {
            App.showToast('error', '拨号失败', err.message);
        }
    },

    async deleteCall(id) {
        if (!confirm('确定删除？')) return;
        try {
            await App.api(`/calls/${id}`, { method: 'DELETE' });
            this.refresh();
        } catch (err) {
            App.showToast('error', '删除失败', err.message);
        }
    },
};
