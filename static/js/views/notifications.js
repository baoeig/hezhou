/**
 * 通知管理视图
 */
Views.notifications = {
    channels: [],
    devices: [],

    async render(container) {
        container.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;flex-wrap:wrap;gap:10px">
                <div>
                    <h2 style="font-size:1.1rem;color:var(--text-heading);margin-bottom:4px">通知渠道管理</h2>
                    <p style="font-size:0.8rem;color:var(--text-muted)">配置接收短信、来电及设备状态变更通知的第三方推送服务、卡片/纯文本消息格式及目标设备绑定</p>
                </div>
                <button class="btn btn-primary" onclick="Views.notifications.openAddModal()">➕ 添加通知渠道</button>
            </div>

            <div class="device-grid" id="channels-grid">
                <div class="empty-state"><p>加载中...</p></div>
            </div>
        `;
        await this.refresh();
    },

    async refresh() {
        try {
            const [resChannels, resDevices] = await Promise.all([
                App.api('/notifications/channels'),
                App.api('/devices').catch(() => ({ devices: [] }))
            ]);

            this.channels = resChannels.channels || [];
            this.devices = resDevices.devices || [];
            const grid = document.getElementById('channels-grid');

            if (this.channels.length === 0) {
                grid.innerHTML = `
                    <div class="empty-state" style="grid-column:1/-1">
                        <div class="icon">🔔</div>
                        <h4>暂无通知渠道</h4>
                        <p>点击上方按钮配置企业微信、飞书、Telegram 或钉钉通知推送</p>
                    </div>`;
                return;
            }

            const typeIcons = {
                wechat: '🟢 企业微信',
                feishu: '💙 飞书',
                telegram: '✈️ Telegram',
                dingtalk: '📌 钉钉',
                webhook: '🌐 自定义 Webhook'
            };

            const msgTypeLabels = {
                card: '🎴 富文本卡片',
                text: '📝 纯文本消息',
                markdown: '🏷️ Markdown'
            };

            grid.innerHTML = this.channels.map(c => {
                const boundDevs = c.devices || ['*'];
                const isAllDevs = boundDevs.includes('*');
                let devLabel = '所有设备';
                if (!isAllDevs) {
                    devLabel = boundDevs.map(imei => {
                        const d = this.devices.find(x => x.imei === imei);
                        return d ? (d.phone_number || d.name || imei.slice(-6)) : imei.slice(-6);
                    }).join(', ');
                }

                const msgTypeStr = c.msg_type || (c.config ? c.config.msg_type : 'card') || 'card';

                return `
                    <div class="device-card">
                        <div class="device-card-header">
                            <div class="device-name" style="display:flex;align-items:center;gap:8px">
                                <span>${typeIcons[c.type] || '🔔 ' + c.type}</span>
                                <span style="font-size:0.9rem;font-weight:600;color:var(--text-primary)">- ${c.name}</span>
                            </div>
                            <span class="tag tag-${c.enabled ? 'green' : 'red'}">${c.enabled ? '已启用' : '已禁用'}</span>
                        </div>
                        <div class="device-meta" style="margin-top:12px">
                            <div class="device-meta-item">
                                <span class="device-meta-label">消息格式</span>
                                <span class="device-meta-value">
                                    <span class="tag tag-orange" style="font-size:0.75rem">${msgTypeLabels[msgTypeStr] || msgTypeStr}</span>
                                </span>
                            </div>
                            <div class="device-meta-item">
                                <span class="device-meta-label">绑定设备</span>
                                <span class="device-meta-value">
                                    <span class="tag tag-purple" style="font-size:0.75rem">${devLabel}</span>
                                </span>
                            </div>
                            <div class="device-meta-item" style="grid-column:1/-1">
                                <span class="device-meta-label">触发事件</span>
                                <span class="device-meta-value">
                                    ${(c.events || []).map(e => `<span class="tag tag-blue" style="font-size:0.7rem;margin-right:2px">${e === 'sms' ? '📩 短信' : e === 'call' ? '📞 来电' : e === 'online' ? '🟢 上线' : e === 'offline' ? '🔴 掉线' : e}</span>`).join('')}
                                </span>
                            </div>
                            <div class="device-meta-item" style="grid-column:1/-1">
                                <span class="device-meta-label">配置信息</span>
                                <span class="device-meta-value" style="font-family:'JetBrains Mono',monospace;font-size:0.75rem;word-break:break-all;color:var(--text-muted)">
                                    ${c.type === 'telegram' ? `ChatID: ${c.config.chat_id || '-'}` : (c.config.webhook_url ? (c.config.webhook_url.substring(0, 45) + '...') : '-')}
                                </span>
                            </div>
                        </div>
                        <div style="display:flex;gap:8px;margin-top:14px;padding-top:10px;border-top:1px solid var(--border-color)">
                            <button class="btn btn-sm" style="flex:1" onclick="Views.notifications.openTestModal(${c.id})">🧪 测试通知</button>
                            <button class="btn btn-sm" onclick="Views.notifications.openEditModal(${c.id})">✏️ 编辑</button>
                            <button class="btn btn-sm btn-danger" onclick="Views.notifications.deleteChannel(${c.id})">🗑️</button>
                        </div>
                    </div>
                `;
            }).join('');

        } catch (err) {
            console.error('加载通知渠道失败:', err);
        }
    },

    async openAddModal() {
        if (this.devices.length === 0) {
            const res = await App.api('/devices').catch(() => ({ devices: [] }));
            this.devices = res.devices || [];
        }
        this.renderFormModal('添加通知渠道');
    },

    async openEditModal(id) {
        if (this.devices.length === 0) {
            const res = await App.api('/devices').catch(() => ({ devices: [] }));
            this.devices = res.devices || [];
        }
        const c = this.channels.find(x => x.id === id);
        if (!c) return;
        this.renderFormModal('编辑通知渠道', c);
    },

    renderFormModal(title, c = null) {
        const isEdit = !!c;
        const type = c ? c.type : 'wechat';
        const msgType = c ? (c.msg_type || (c.config ? c.config.msg_type : 'card')) : 'card';
        const config = c ? c.config : {};
        const events = c ? (c.events || []) : ['sms', 'call', 'online', 'offline'];
        const boundDevices = c ? (c.devices || ['*']) : ['*'];
        const isAllDevs = boundDevices.includes('*');
        const enabled = c ? c.enabled : true;

        const bodyHtml = `
            <div class="form-group">
                <label class="form-label">渠道名称</label>
                <input class="form-input" id="ch-name" value="${c ? c.name : ''}" placeholder="例如: 运维群接收机器人">
            </div>

            <div class="form-group">
                <label class="form-label">渠道类型</label>
                <select class="form-select" id="ch-type" onchange="Views.notifications.onTypeChange(this.value)">
                    <option value="wechat" ${type === 'wechat' ? 'selected' : ''}>企业微信群机器人 (Webhook)</option>
                    <option value="feishu" ${type === 'feishu' ? 'selected' : ''}>飞书群机器人 (Webhook)</option>
                    <option value="telegram" ${type === 'telegram' ? 'selected' : ''}>Telegram Bot (Bot Token + Chat ID)</option>
                    <option value="dingtalk" ${type === 'dingtalk' ? 'selected' : ''}>钉钉群机器人 (Webhook)</option>
                    <option value="webhook" ${type === 'webhook' ? 'selected' : ''}>自定义 HTTP Webhook</option>
                </select>
            </div>

            <div class="form-group">
                <label class="form-label">消息格式 / 消息类型</label>
                <select class="form-select" id="ch-msg-type">
                    <option value="card" ${msgType === 'card' ? 'selected' : ''}>🎴 交互卡片 / 富文本模式 (包含颜色/排版/格式化时间)</option>
                    <option value="text" ${msgType === 'text' ? 'selected' : ''}>📝 纯文本模式 (无 Markdown 语法，干净整洁)</option>
                    <option value="markdown" ${msgType === 'markdown' ? 'selected' : ''}>🏷️ 标准 Markdown 格式</option>
                </select>
            </div>

            <div id="cfg-webhook-container" class="form-group" style="${type === 'telegram' ? 'display:none' : ''}">
                <label class="form-label">Webhook URL</label>
                <input class="form-input" id="cfg-webhook" value="${config.webhook_url || ''}" placeholder="https://...">
            </div>

            <div id="cfg-telegram-container" style="${type !== 'telegram' ? 'display:none' : ''}">
                <div class="form-group">
                    <label class="form-label">Telegram Bot Token</label>
                    <input class="form-input" id="cfg-tg-token" value="${config.bot_token || ''}" placeholder="123456789:ABCdefGHI...">
                </div>
                <div class="form-group">
                    <label class="form-label">Telegram Chat ID</label>
                    <input class="form-input" id="cfg-tg-chat" value="${config.chat_id || ''}" placeholder="-100123456789">
                </div>
            </div>

            <div class="form-group">
                <label class="form-label">绑定目标设备选择</label>
                <div style="padding:10px;background:var(--bg-tertiary);border-radius:6px;font-size:0.85rem">
                    <label style="display:flex;align-items:center;gap:6px;margin-bottom:8px;font-weight:600">
                        <input type="checkbox" id="dev-all" ${isAllDevs ? 'checked' : ''} onchange="Views.notifications.onToggleAllDevs(this.checked)">
                        🌐 全部设备 (广播所有设备的通知)
                    </label>
                    <div id="dev-list-container" style="${isAllDevs ? 'display:none;' : ''}display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:6px">
                        ${this.devices.length === 0 ? '<div style="color:var(--text-muted)">暂无已注册设备</div>' : this.devices.map(d => `
                            <label style="display:flex;align-items:center;gap:4px">
                                <input type="checkbox" class="dev-item" value="${d.imei}" ${boundDevices.includes(d.imei) ? 'checked' : ''}>
                                ${d.name || d.phone_number || d.imei}
                            </label>
                        `).join('')}
                    </div>
                </div>
            </div>

            <div class="form-group">
                <label class="form-label">触发事件过滤</label>
                <div style="display:flex;gap:12px;flex-wrap:wrap;font-size:0.85rem">
                    <label style="display:flex;align-items:center;gap:4px">
                        <input type="checkbox" id="ev-sms" ${events.includes('sms') ? 'checked' : ''}> 📩 接收新短信
                    </label>
                    <label style="display:flex;align-items:center;gap:4px">
                        <input type="checkbox" id="ev-call" ${events.includes('call') ? 'checked' : ''}> 📞 VoLTE 来电
                    </label>
                    <label style="display:flex;align-items:center;gap:4px">
                        <input type="checkbox" id="ev-online" ${events.includes('online') ? 'checked' : ''}> 🟢 设备上线
                    </label>
                    <label style="display:flex;align-items:center;gap:4px">
                        <input type="checkbox" id="ev-offline" ${events.includes('offline') ? 'checked' : ''}> 🔴 设备掉线
                    </label>
                </div>
            </div>

            <div class="form-group" style="margin:0">
                <label style="display:flex;align-items:center;gap:6px;font-size:0.85rem">
                    <input type="checkbox" id="ch-enabled" ${enabled ? 'checked' : ''}> 启用此通知渠道
                </label>
            </div>
        `;

        const footerHtml = `
            <button class="btn btn-sm" onclick="Views.notifications.testFormConfig()">🧪 测试当前配置</button>
            <button class="btn btn-sm" onclick="App.closeModal()">取消</button>
            <button class="btn btn-primary btn-sm" onclick="Views.notifications.saveChannel(${isEdit ? c.id : 'null'})">保存</button>
        `;

        App.openModal(title, bodyHtml, footerHtml);
    },

    onToggleAllDevs(isAllChecked) {
        const container = document.getElementById('dev-list-container');
        if (container) {
            container.style.display = isAllChecked ? 'none' : 'grid';
        }
    },

    onTypeChange(val) {
        const whContainer = document.getElementById('cfg-webhook-container');
        const tgContainer = document.getElementById('cfg-telegram-container');
        if (val === 'telegram') {
            whContainer.style.display = 'none';
            tgContainer.style.display = '';
        } else {
            whContainer.style.display = '';
            tgContainer.style.display = 'none';
        }
    },

    async testFormConfig() {
        const type = document.getElementById('ch-type').value;
        const msgType = document.getElementById('ch-msg-type').value;
        let config = { msg_type: msgType };
        if (type === 'telegram') {
            const token = document.getElementById('cfg-tg-token').value.trim();
            const chatId = document.getElementById('cfg-tg-chat').value.trim();
            if (!token || !chatId) {
                App.showToast('error', '测试失败', '请填写 Telegram Bot Token 和 Chat ID');
                return;
            }
            config.bot_token = token;
            config.chat_id = chatId;
        } else {
            const webhookUrl = document.getElementById('cfg-webhook').value.trim();
            if (!webhookUrl) {
                App.showToast('error', '测试失败', '请填写 Webhook URL');
                return;
            }
            config.webhook_url = webhookUrl;
        }

        try {
            App.showToast('info', '正在发送测试通知...', '');
            const res = await App.api('/notifications/test', {
                method: 'POST',
                body: JSON.stringify({ type, config, test_type: 'test' }),
            });
            App.showToast('info', '✅ 测试成功！通知已送达', res.message || '');
        } catch (err) {
            App.showToast('error', '测试失败', err.message);
        }
    },

    openTestModal(channelId) {
        const c = this.channels.find(x => x.id === channelId);
        if (!c) return;

        const bodyHtml = `
            <p style="font-size:0.85rem;color:var(--text-muted);margin-bottom:14px">请选择要模拟测试的通知事件类型：</p>
            <div class="form-group">
                <label class="form-label">测试类型</label>
                <select class="form-select" id="test-type-select">
                    <option value="test">🧪 基础联通性测试消息</option>
                    <option value="sms">📩 模拟接收短信通知</option>
                    <option value="call">📞 模拟 VoLTE 来电通知</option>
                    <option value="online">🟢 模拟设备上线通知</option>
                    <option value="offline">🔴 模拟设备掉线通知</option>
                </select>
            </div>
            <div class="form-group" style="margin:0">
                <label class="form-label">自定义测试消息 (可选)</label>
                <input class="form-input" id="test-custom-msg" placeholder="输入自定义测试消息文本...">
            </div>
        `;

        const footerHtml = `
            <button class="btn btn-sm" onclick="App.closeModal()">取消</button>
            <button class="btn btn-primary btn-sm" onclick="Views.notifications.runChannelTest(${channelId})">🚀 发送测试通知</button>
        `;

        App.openModal(`发送测试通知 — ${c.name}`, bodyHtml, footerHtml);
    },

    async runChannelTest(channelId) {
        const testType = document.getElementById('test-type-select').value;
        const customMsg = document.getElementById('test-custom-msg').value.trim();
        const c = this.channels.find(x => x.id === channelId);
        if (!c) return;

        const config = Object.assign({}, c.config, { msg_type: c.msg_type || 'card' });

        try {
            App.showToast('info', '正在发送测试通知...', '');
            const res = await App.api('/notifications/test', {
                method: 'POST',
                body: JSON.stringify({ type: c.type, config, test_type: testType, message: customMsg }),
            });
            App.showToast('info', '✅ 测试成功！通知已发送', res.message || '');
            App.closeModal();
        } catch (err) {
            App.showToast('error', '测试通知失败', err.message);
        }
    },

    async saveChannel(id) {
        const name = document.getElementById('ch-name').value.trim();
        const type = document.getElementById('ch-type').value;
        const msgType = document.getElementById('ch-msg-type').value;
        const enabled = document.getElementById('ch-enabled').checked;

        if (!name) {
            App.showToast('error', '保存失败', '请输入渠道名称');
            return;
        }

        let config = { msg_type: msgType };
        if (type === 'telegram') {
            const token = document.getElementById('cfg-tg-token').value.trim();
            const chatId = document.getElementById('cfg-tg-chat').value.trim();
            if (!token || !chatId) {
                App.showToast('error', '保存失败', '请填写 Telegram Bot Token 和 Chat ID');
                return;
            }
            config.bot_token = token;
            config.chat_id = chatId;
        } else {
            const webhookUrl = document.getElementById('cfg-webhook').value.trim();
            if (!webhookUrl) {
                App.showToast('error', '保存失败', '请填写 Webhook URL');
                return;
            }
            config.webhook_url = webhookUrl;
        }

        const events = [];
        if (document.getElementById('ev-sms').checked) events.push('sms');
        if (document.getElementById('ev-call').checked) events.push('call');
        if (document.getElementById('ev-online').checked) events.push('online');
        if (document.getElementById('ev-offline').checked) events.push('offline');

        const devices = [];
        const isAllDevs = document.getElementById('dev-all').checked;
        if (isAllDevs) {
            devices.push('*');
        } else {
            document.querySelectorAll('.dev-item:checked').forEach(el => {
                devices.push(el.value);
            });
            if (devices.length === 0) {
                devices.push('*');
            }
        }

        try {
            if (id) {
                await App.api(`/notifications/channels/${id}`, {
                    method: 'PUT',
                    body: JSON.stringify({ name, type, config, msg_type: msgType, events, devices, enabled }),
                });
                App.showToast('info', '✅ 通知渠道已更新', '');
            } else {
                await App.api('/notifications/channels', {
                    method: 'POST',
                    body: JSON.stringify({ name, type, config, msg_type: msgType, events, devices, enabled }),
                });
                App.showToast('info', '✅ 新增通知渠道成功', '');
            }
            App.closeModal();
            this.refresh();
        } catch (err) {
            App.showToast('error', '保存失败', err.message);
        }
    },

    async deleteChannel(id) {
        if (!confirm('确定要删除此通知渠道吗？')) return;
        try {
            await App.api(`/notifications/channels/${id}`, { method: 'DELETE' });
            App.showToast('info', '✅ 通知渠道已删除', '');
            this.refresh();
        } catch (err) {
            App.showToast('error', '删除失败', err.message);
        }
    }
};
