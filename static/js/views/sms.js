/**
 * 短信管理视图
 */
Views.sms = {
    page: 1,
    size: 15,
    filters: { device_imei: '', direction: '', phone: '', search: '' },

    async render(container) {
        App.data.smsUnread = 0;
        App.updateSmsBadge();

        container.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;flex-wrap:wrap;gap:10px">
                <div style="display:flex;gap:8px;flex-wrap:wrap">
                    <input class="form-input" style="width:180px" id="sms-search" placeholder="🔍 搜索短信内容..." oninput="Views.sms.onSearch(this.value)">
                    <input class="form-input" style="width:140px" id="sms-phone-filter" placeholder="按号码筛选" oninput="Views.sms.onFilterPhone(this.value)">
                    <select class="form-select" style="width:120px" id="sms-dir-filter" onchange="Views.sms.onFilterDir(this.value)">
                        <option value="">全部方向</option>
                        <option value="incoming">接收</option>
                        <option value="outgoing">发送</option>
                    </select>
                </div>
                <button class="btn btn-primary" onclick="Views.sms.openSendModal()">✉️ 发送短信</button>
            </div>
            <div class="card">
                <div class="card-body" style="padding:0">
                    <div class="table-container">
                        <table>
                            <thead>
                                <tr>
                                    <th>方向</th>
                                    <th>对方号码</th>
                                    <th>内容</th>
                                    <th>接收卡号(本机) / 设备</th>
                                    <th>时间</th>
                                    <th>操作</th>
                                </tr>
                            </thead>
                            <tbody id="sms-tbody">
                                <tr><td colspan="6" style="text-align:center;padding:40px;color:var(--text-muted)">加载中...</td></tr>
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
            <div class="pagination" id="sms-pagination"></div>
        `;
        await this.refresh();
    },

    async refresh() {
        try {
            const params = new URLSearchParams({
                page: this.page,
                size: this.size,
                ...this.filters,
            });
            const res = await App.api(`/sms?${params}`);
            const messages = res.messages || [];
            const tbody = document.getElementById('sms-tbody');

            if (messages.length === 0) {
                tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:40px;color:var(--text-muted)">暂无短信记录</td></tr>';
            } else {
                tbody.innerHTML = messages.map(m => `
                    <tr>
                        <td><span class="tag ${m.direction === 'incoming' ? 'tag-blue' : 'tag-green'}">${m.direction === 'incoming' ? '📥 接收' : '📤 发送'}</span></td>
                        <td style="font-family:'JetBrains Mono',monospace;font-size:0.8rem">${m.phone}</td>
                        <td style="max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${(m.content || '').replace(/"/g, '&quot;')}">${m.content || ''}</td>
                        <td>
                            <div style="font-size:0.8rem;font-weight:600;color:var(--color-primary)">${m.device_phone || '-'}</div>
                            <div style="font-size:0.75rem;color:var(--text-muted)">${m.device_name || m.imei || '-'}</div>
                        </td>
                        <td style="font-size:0.8rem;white-space:nowrap">${App.formatTime(m.sms_time || m.created_at)}</td>
                        <td>
                            <button class="btn btn-sm btn-icon" title="查看" onclick="Views.sms.showDetail(${m.id})">👁️</button>
                            <button class="btn btn-sm btn-icon" title="删除" onclick="Views.sms.deleteSms(${m.id})">🗑️</button>
                        </td>
                    </tr>
                `).join('');
            }

            // 分页
            this.renderPagination(res.page, res.pages, res.total);
        } catch (err) {
            console.error('短信列表加载失败:', err);
        }
    },

    renderPagination(current, totalPages, totalItems) {
        const el = document.getElementById('sms-pagination');
        if (totalPages <= 1) { el.innerHTML = ''; return; }

        let html = `<span class="page-info">共 ${totalItems} 条</span>`;
        html += `<button class="page-btn" ${current <= 1 ? 'disabled' : ''} onclick="Views.sms.goPage(${current - 1})">‹</button>`;

        for (let i = 1; i <= totalPages; i++) {
            if (i === 1 || i === totalPages || Math.abs(i - current) <= 2) {
                html += `<button class="page-btn ${i === current ? 'active' : ''}" onclick="Views.sms.goPage(${i})">${i}</button>`;
            } else if (i === current - 3 || i === current + 3) {
                html += '<span class="page-info">…</span>';
            }
        }

        html += `<button class="page-btn" ${current >= totalPages ? 'disabled' : ''} onclick="Views.sms.goPage(${current + 1})">›</button>`;
        el.innerHTML = html;
    },

    goPage(p) { this.page = p; this.refresh(); },

    onSearch(val) {
        this.filters.search = val;
        this.page = 1;
        clearTimeout(this._searchTimer);
        this._searchTimer = setTimeout(() => this.refresh(), 300);
    },

    onFilterPhone(val) {
        this.filters.phone = val;
        this.page = 1;
        clearTimeout(this._phoneTimer);
        this._phoneTimer = setTimeout(() => this.refresh(), 300);
    },

    onFilterDir(val) {
        this.filters.direction = val;
        this.page = 1;
        this.refresh();
    },

    async showDetail(id) {
        try {
            const m = await App.api(`/sms/${id}`);
            App.openModal('短信详情', `
                <div style="font-size:0.85rem;line-height:1.8">
                    <p><strong>方向:</strong> <span class="tag ${m.direction === 'incoming' ? 'tag-blue' : 'tag-green'}">${m.direction === 'incoming' ? '接收' : '发送'}</span></p>
                    <p><strong>对方号码:</strong> ${m.phone}</p>
                    <p><strong>接收卡号(本机):</strong> <strong style="color:var(--color-primary)">${m.device_phone || '-'}</strong></p>
                    <p><strong>接收设备:</strong> ${m.device_name || m.imei || '-'}</p>
                    <p><strong>时间:</strong> ${App.formatTime(m.sms_time || m.created_at)}</p>
                    <hr style="border-color:var(--border-color);margin:12px 0">
                    <p style="white-space:pre-wrap;color:var(--text-primary)">${m.content || ''}</p>
                </div>
            `);
        } catch (err) {
            App.showToast('error', '获取详情失败', err.message);
        }
    },

    openSendModal() {
        const bodyHtml = `
            <div class="form-group">
                <label class="form-label">选择设备</label>
                <select class="form-select" id="send-sms-device"><option value="">加载中...</option></select>
            </div>
            <div class="form-group">
                <label class="form-label">目标号码</label>
                <input class="form-input" id="send-sms-to" placeholder="输入手机号码">
            </div>
            <div class="form-group">
                <label class="form-label">短信内容</label>
                <textarea class="form-textarea" id="send-sms-content" placeholder="输入短信内容..." rows="4"></textarea>
            </div>
        `;
        App.openModal('发送短信', bodyHtml, `
            <button class="btn" onclick="App.closeModal()">取消</button>
            <button class="btn btn-primary" onclick="Views.sms.doSend()">发送</button>
        `);

        // 加载设备列表
        App.api('/devices').then(res => {
            const sel = document.getElementById('send-sms-device');
            const devices = (res.devices || []).filter(d => d.status === 'online');
            if (devices.length === 0) {
                sel.innerHTML = '<option value="">无在线设备</option>';
            } else {
                sel.innerHTML = devices.map(d =>
                    `<option value="${d.imei}">${d.name || d.imei} (${d.operator || ''})</option>`
                ).join('');
            }
        });
    },

    async doSend() {
        const imei = document.getElementById('send-sms-device')?.value;
        const to = document.getElementById('send-sms-to')?.value?.trim();
        const content = document.getElementById('send-sms-content')?.value?.trim();

        if (!imei) return App.showToast('warning', '请选择设备', '');
        if (!to) return App.showToast('warning', '请输入目标号码', '');
        if (!content) return App.showToast('warning', '请输入短信内容', '');

        try {
            await App.api('/sms/send', {
                method: 'POST',
                body: JSON.stringify({ imei, to, content }),
            });
            App.showToast('sms', '✅ 短信已发送', `发送至 ${to}`);
            App.closeModal();
            this.refresh();
        } catch (err) {
            App.showToast('error', '发送失败', err.message);
        }
    },

    async deleteSms(id) {
        if (!confirm('确定删除这条短信？')) return;
        try {
            await App.api(`/sms/${id}`, { method: 'DELETE' });
            this.refresh();
        } catch (err) {
            App.showToast('error', '删除失败', err.message);
        }
    },
};
