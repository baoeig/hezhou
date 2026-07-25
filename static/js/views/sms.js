/**
 * 短信管理视图
 */
Views.sms = {
    page: 1,
    size: 15,
    filters: { device_imei: '', direction: '', phone: '', search: '' },

    escapeHtml(value) {
        return String(value ?? '').replace(/[&<>'"]/g, ch => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
        })[ch]);
    },

    statusLabel(status) {
        return ({ received: '已接收', sent: '已提交', queued: '发送中', error: '失败' })[status] || status || '-';
    },

    routeInfo(message) {
        const incoming = message.direction === 'incoming';
        const own = message.device_phone || '本机卡号未知';
        const peer = message.phone || '未知号码';
        return {
            incoming,
            from: incoming ? peer : own,
            to: incoming ? own : peer,
            fromRole: incoming ? '发送方' : '本机卡',
            toRole: incoming ? '本机卡' : '接收方',
        };
    },

    async render(container) {
        App.data.smsUnread = 0;
        App.updateSmsBadge();
        container.innerHTML = `
            <div class="section-toolbar sms-toolbar">
                <div class="section-intro"><h2>短信记录</h2><p>按 SIM 卡、方向、号码或内容快速查找</p></div>
                <button class="btn btn-primary" onclick="Views.sms.openSendModal()">✉️ 发送短信</button>
            </div>
            <div class="sms-summary-grid" id="sms-summary"><div class="sms-summary-card"><span>加载中</span></div></div>
            <div class="filter-bar sms-filter-bar">
                <input class="form-input" id="sms-search" placeholder="🔍 搜索短信内容" oninput="Views.sms.onSearch(this.value)">
                <input class="form-input" id="sms-phone-filter" placeholder="按对方号码筛选" oninput="Views.sms.onFilterPhone(this.value)">
                <select class="form-select" id="sms-device-filter" onchange="Views.sms.onFilterDevice(this.value)"><option value="">全部 SIM 卡</option></select>
                <select class="form-select" id="sms-dir-filter" onchange="Views.sms.onFilterDir(this.value)">
                    <option value="">全部方向</option><option value="incoming">接收</option><option value="outgoing">发送</option>
                </select>
            </div>
            <div class="card sms-table-card">
                <div class="card-body" style="padding:0">
                    <div class="table-container sms-desktop-table">
                        <table class="sms-table">
                            <thead><tr><th>类型</th><th>短信路由</th><th>内容</th><th>状态</th><th>时间</th><th>操作</th></tr></thead>
                            <tbody id="sms-tbody"><tr><td colspan="6" class="table-loading">加载中...</td></tr></tbody>
                        </table>
                    </div>
                    <div class="sms-mobile-list" id="sms-mobile-list"></div>
                </div>
            </div>
            <div class="pagination" id="sms-pagination"></div>`;

        await Promise.all([this.loadDeviceFilter(), this.refresh()]);
    },

    async loadDeviceFilter() {
        try {
            const res = await App.api('/devices');
            const select = document.getElementById('sms-device-filter');
            if (!select) return;
            select.innerHTML = '<option value="">全部 SIM 卡</option>' + (res.devices || []).map(d =>
                `<option value="${this.escapeHtml(d.imei)}" ${this.filters.device_imei === d.imei ? 'selected' : ''}>${this.escapeHtml(d.name || d.phone_number || d.imei)} · ${this.escapeHtml(d.operator || '未知')}</option>`
            ).join('');
        } catch (err) {
            console.error('加载设备筛选失败:', err);
        }
    },

    renderSummary(stats, total) {
        const today = stats.today || {};
        const month = stats.month || {};
        const el = document.getElementById('sms-summary');
        if (!el) return;
        el.innerHTML = `
            <div class="sms-summary-card accent"><span>今日短信</span><strong>${today.total || 0}</strong><small>今天的收发总量</small></div>
            <div class="sms-summary-card incoming"><span>今日接收</span><strong>${today.incoming || 0}</strong><small>来自外部联系人</small></div>
            <div class="sms-summary-card outgoing"><span>今日发送</span><strong>${today.outgoing || 0}</strong><small>由本机 SIM 发出</small></div>
            <div class="sms-summary-card"><span>近 30 天</span><strong>${month.total || 0}</strong><small>历史累计 ${total || 0} 条</small></div>`;
    },

    async refresh() {
        try {
            const params = new URLSearchParams({ page: this.page, size: this.size, ...this.filters });
            const [res, stats] = await Promise.all([App.api(`/sms?${params}`), App.api('/sms/stats')]);
            const messages = res.messages || [];
            this.renderSummary(stats, res.total);
            this.renderRows(messages);
            this.renderPagination(res.page, res.pages, res.total);
        } catch (err) {
            console.error('短信列表加载失败:', err);
            const tbody = document.getElementById('sms-tbody');
            if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="table-loading">短信数据加载失败</td></tr>';
        }
    },

    renderRows(messages) {
        const tbody = document.getElementById('sms-tbody');
        const mobileList = document.getElementById('sms-mobile-list');
        if (!messages.length) {
            tbody.innerHTML = '<tr><td colspan="6" class="table-loading">暂无符合条件的短信记录</td></tr>';
            mobileList.innerHTML = '<div class="empty-state"><div class="icon">💬</div><p>暂无符合条件的短信记录</p></div>';
            return;
        }

        tbody.innerHTML = messages.map(m => {
            const route = this.routeInfo(m);
            const directionClass = route.incoming ? 'incoming' : 'outgoing';
            return `
                <tr>
                    <td><span class="sms-direction ${directionClass}">${route.incoming ? '📥 接收' : '📤 发送'}</span></td>
                    <td>
                        <div class="sms-route-cell">
                            <div><span>${route.fromRole}</span><strong>${this.escapeHtml(route.from)}</strong></div>
                            <b>→</b>
                            <div><span>${route.toRole}</span><strong>${this.escapeHtml(route.to)}</strong></div>
                        </div>
                        <small class="sms-device-hint">${this.escapeHtml(m.device_name || m.imei || '')}</small>
                    </td>
                    <td><div class="sms-content-cell" title="${this.escapeHtml(m.content || '')}">${this.escapeHtml(m.content || '(空短信)')}</div></td>
                    <td><span class="sms-status ${m.status === 'error' ? 'error' : ''}">${this.escapeHtml(this.statusLabel(m.status))}</span></td>
                    <td class="sms-time-cell">${this.escapeHtml(App.formatTime(m.sms_time || m.created_at))}</td>
                    <td><div class="row-actions"><button class="btn btn-sm btn-icon" title="查看详情" onclick="Views.sms.showDetail(${m.id})">👁️</button><button class="btn btn-sm btn-icon danger-icon" title="删除" onclick="Views.sms.deleteSms(${m.id})">🗑️</button></div></td>
                </tr>`;
        }).join('');

        mobileList.innerHTML = messages.map(m => {
            const route = this.routeInfo(m);
            const directionClass = route.incoming ? 'incoming' : 'outgoing';
            return `
                <article class="sms-mobile-card ${directionClass}">
                    <div class="sms-mobile-head">
                        <div><span class="sms-direction ${directionClass}">${route.incoming ? '📥 接收' : '📤 发送'}</span><span class="sms-status">${this.escapeHtml(this.statusLabel(m.status))}</span></div>
                        <time>${this.escapeHtml(App.formatTime(m.sms_time || m.created_at))}</time>
                    </div>
                    <div class="sms-route-cell mobile">
                        <div><span>${route.fromRole}</span><strong>${this.escapeHtml(route.from)}</strong></div><b>→</b><div><span>${route.toRole}</span><strong>${this.escapeHtml(route.to)}</strong></div>
                    </div>
                    <div class="sms-mobile-content">${this.escapeHtml(m.content || '(空短信)')}</div>
                    <div class="sms-mobile-footer"><span>经由 ${this.escapeHtml(m.device_name || m.device_phone || m.imei || '未知设备')}</span><div class="row-actions"><button class="btn btn-sm btn-icon" onclick="Views.sms.showDetail(${m.id})">👁️</button><button class="btn btn-sm btn-icon danger-icon" onclick="Views.sms.deleteSms(${m.id})">🗑️</button></div></div>
                </article>`;
        }).join('');
    },

    renderPagination(current, totalPages, totalItems) {
        const el = document.getElementById('sms-pagination');
        if (totalPages <= 1) { el.innerHTML = totalItems ? `<span class="page-info">共 ${totalItems} 条</span>` : ''; return; }
        let html = `<span class="page-info">共 ${totalItems} 条</span><button class="page-btn" ${current <= 1 ? 'disabled' : ''} onclick="Views.sms.goPage(${current - 1})">‹</button>`;
        for (let i = 1; i <= totalPages; i++) {
            if (i === 1 || i === totalPages || Math.abs(i - current) <= 2) html += `<button class="page-btn ${i === current ? 'active' : ''}" onclick="Views.sms.goPage(${i})">${i}</button>`;
            else if (i === current - 3 || i === current + 3) html += '<span class="page-info">…</span>';
        }
        html += `<button class="page-btn" ${current >= totalPages ? 'disabled' : ''} onclick="Views.sms.goPage(${current + 1})">›</button>`;
        el.innerHTML = html;
    },

    goPage(page) { this.page = page; this.refresh(); },
    onSearch(value) { this.filters.search = value; this.page = 1; clearTimeout(this._searchTimer); this._searchTimer = setTimeout(() => this.refresh(), 300); },
    onFilterPhone(value) { this.filters.phone = value; this.page = 1; clearTimeout(this._phoneTimer); this._phoneTimer = setTimeout(() => this.refresh(), 300); },
    onFilterDir(value) { this.filters.direction = value; this.page = 1; this.refresh(); },
    onFilterDevice(value) { this.filters.device_imei = value; this.page = 1; this.refresh(); },

    async showDetail(id) {
        try {
            const m = await App.api(`/sms/${id}`);
            const route = this.routeInfo(m);
            App.openModal('短信详情', `
                <div class="sms-detail-route"><div><span>${route.fromRole}</span><strong>${this.escapeHtml(route.from)}</strong></div><b>→</b><div><span>${route.toRole}</span><strong>${this.escapeHtml(route.to)}</strong></div></div>
                <div class="sms-detail-meta"><span>类型：${route.incoming ? '接收' : '发送'}</span><span>状态：${this.escapeHtml(this.statusLabel(m.status))}</span><span>设备：${this.escapeHtml(m.device_name || m.imei || '-')}</span><span>时间：${this.escapeHtml(App.formatTime(m.sms_time || m.created_at))}</span></div>
                <div class="sms-detail-content">${this.escapeHtml(m.content || '(空短信)')}</div>`);
        } catch (err) {
            App.showToast('error', '获取短信详情失败', err.message);
        }
    },

    openSendModal() {
        App.openModal('发送短信', `
            <div class="form-group"><label class="form-label">发送 SIM 卡</label><select class="form-select" id="send-sms-device"><option value="">加载中...</option></select></div>
            <div class="form-group"><label class="form-label">目标号码</label><input class="form-input" id="send-sms-to" placeholder="输入手机号码"></div>
            <div class="form-group"><label class="form-label">短信内容</label><textarea class="form-textarea" id="send-sms-content" placeholder="输入短信内容..." rows="5" oninput="Views.sms.updateCounter(this.value)"></textarea><div class="sms-counter" id="sms-counter">0 字 · 预计 0 条短信</div></div>`,
            '<button class="btn" onclick="App.closeModal()">取消</button><button class="btn btn-primary" onclick="Views.sms.doSend()">发送短信</button>');

        App.api('/devices').then(res => {
            const select = document.getElementById('send-sms-device');
            const devices = (res.devices || []).filter(d => d.status === 'online');
            select.innerHTML = devices.length ? devices.map(d => `<option value="${this.escapeHtml(d.imei)}">${this.escapeHtml(d.name || d.phone_number || d.imei)} · ${this.escapeHtml(d.operator || '')}</option>`).join('') : '<option value="">无在线设备</option>';
        });
    },

    updateCounter(value) {
        const chars = [...String(value || '')].length;
        const segments = chars === 0 ? 0 : chars <= 70 ? 1 : Math.ceil(chars / 67);
        const el = document.getElementById('sms-counter');
        if (el) el.textContent = `${chars} 字 · 预计 ${segments} 条短信${segments > 1 ? '（长短信分段）' : ''}`;
    },

    async doSend() {
        const imei = document.getElementById('send-sms-device')?.value;
        const to = document.getElementById('send-sms-to')?.value?.trim();
        const content = document.getElementById('send-sms-content')?.value?.trim();
        if (!imei) return App.showToast('warning', '请选择发送 SIM 卡', '');
        if (!to) return App.showToast('warning', '请输入目标号码', '');
        if (!content) return App.showToast('warning', '请输入短信内容', '');
        try {
            await App.api('/sms/send', { method: 'POST', body: JSON.stringify({ imei, to, content }) });
            App.showToast('sms', '短信已提交', `发送至 ${to}`);
            App.closeModal();
            this.refresh();
        } catch (err) {
            App.showToast('error', '发送失败', err.message);
        }
    },

    async deleteSms(id) {
        if (!confirm('确定删除这条短信记录吗？')) return;
        try { await App.api(`/sms/${id}`, { method: 'DELETE' }); this.refresh(); }
        catch (err) { App.showToast('error', '删除失败', err.message); }
    },
};
