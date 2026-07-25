/**
 * 合宙 Air780EPV 管理后台 — 前端核心
 */

const App = {
    currentView: 'dashboard',
    ws: null,
    wsRetryCount: 0,
    wsMaxRetry: 50,
    toastId: 0,
    data: {
        devices: [],
        smsUnread: 0,
    },

    // ------------------------------------------------------------------
    // 初始化
    // ------------------------------------------------------------------
    init() {
        this.bindNav();
        this.connectWebSocket();
        this.navigate(window.location.hash.slice(1) || 'dashboard');
        // 定期刷新系统状态
        setInterval(() => {
            if (this.currentView === 'system') {
                Views.system.refresh();
            }
        }, 5000);
        // 首页与设备页需要持续更新心跳、信号和主机健康状态。
        setInterval(() => {
            if (this.currentView === 'dashboard') Views.dashboard.refresh();
            if (this.currentView === 'devices') Views.devices.refresh();
        }, 30000);
    },

    // ------------------------------------------------------------------
    // SPA 路由
    // ------------------------------------------------------------------
    bindNav() {
        document.querySelectorAll('.nav-item[data-view]').forEach(el => {
            el.addEventListener('click', () => {
                this.navigate(el.dataset.view);
                if (window.innerWidth <= 768) {
                    document.getElementById('sidebar')?.classList.remove('open');
                }
            });
        });
        window.addEventListener('hashchange', () => {
            this.navigate(window.location.hash.slice(1) || 'dashboard');
        });
    },

    navigate(view) {
        this.currentView = view;
        window.location.hash = view;

        // 更新导航高亮
        document.querySelectorAll('.nav-item').forEach(el => {
            el.classList.toggle('active', el.dataset.view === view);
        });

        // 更新标题
        const titles = {
            dashboard: '📊 概览',
            devices: '📡 设备管理',
            sms: '💬 短信管理',
            calls: '📞 来电记录',
            notifications: '🔔 通知管理',
            system: '🖥️ 系统监控',
        };
        document.getElementById('page-title').textContent = titles[view] || '';

        // 渲染视图
        const container = document.getElementById('view-container');
        container.innerHTML = '<div class="empty-state"><div class="icon">⏳</div><h4>加载中...</h4></div>';
        container.className = 'page-content animate-in';

        if (Views[view]) {
            Views[view].render(container);
        }
    },

    // ------------------------------------------------------------------
    // WebSocket
    // ------------------------------------------------------------------
    connectWebSocket() {
        const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        const url = `${protocol}//${location.host}/ws`;

        try {
            this.ws = new WebSocket(url);
        } catch (e) {
            this.updateWsStatus(false);
            return;
        }

        this.ws.onopen = () => {
            this.wsRetryCount = 0;
            this.updateWsStatus(true);
            console.log('[WS] 已连接');
        };

        this.ws.onmessage = (e) => {
            try {
                const msg = JSON.parse(e.data);
                this.handleWsMessage(msg);
            } catch (err) {
                console.error('[WS] 解析失败:', err);
            }
        };

        this.ws.onclose = () => {
            this.updateWsStatus(false);
            if (this.wsRetryCount < this.wsMaxRetry) {
                this.wsRetryCount++;
                const delay = Math.min(1000 * this.wsRetryCount, 10000);
                console.log(`[WS] 断开, ${delay / 1000}s 后重连...`);
                setTimeout(() => this.connectWebSocket(), delay);
            }
        };

        this.ws.onerror = () => {
            this.updateWsStatus(false);
        };

        // 心跳
        setInterval(() => {
            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                this.ws.send('ping');
            }
        }, 30000);
    },

    handleWsMessage(msg) {
        const { type, data } = msg;

        switch (type) {
            case 'new_sms':
                this.showToast('sms', '📩 新短信', `来自 ${data.sender}: ${(data.content || '').slice(0, 60)}`);
                this.data.smsUnread++;
                this.updateSmsBadge();
                if (this.currentView === 'sms') Views.sms.refresh();
                if (this.currentView === 'dashboard') Views.dashboard.refresh();
                break;

            case 'incoming_call':
                this.showToast('call', '📞 来电', `设备 ${data.imei} 收到来电: ${data.phone}`);
                if (this.currentView === 'calls') Views.calls.refresh();
                if (this.currentView === 'dashboard') Views.dashboard.refresh();
                break;

            case 'device_online':
            case 'device_offline':
            case 'device_update':
                if (this.currentView === 'devices') Views.devices.refresh();
                if (this.currentView === 'dashboard') Views.dashboard.refresh();
                if (type === 'device_offline') {
                    this.showToast('warning', '⚠️ 设备离线', `${data.imei || data.port} 已断开`);
                }
                break;

            case 'sms_sent':
                this.showToast('sms', '✅ 短信已发送', '');
                break;
        }
    },

    updateWsStatus(connected) {
        const dot = document.querySelector('.ws-indicator .dot');
        const label = document.querySelector('.ws-indicator .label');
        if (dot) dot.className = 'dot' + (connected ? '' : ' disconnected');
        if (label) label.textContent = connected ? '实时连接' : '已断开';
    },

    updateSmsBadge() {
        const badge = document.getElementById('sms-badge');
        if (badge) {
            badge.textContent = this.data.smsUnread;
            badge.style.display = this.data.smsUnread > 0 ? '' : 'none';
        }
    },

    // ------------------------------------------------------------------
    // Toast 通知
    // ------------------------------------------------------------------
    showToast(type, title, message, duration = 5000) {
        const container = document.getElementById('toast-container');
        if (!container) return;

        const id = ++this.toastId;
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.id = `toast-${id}`;

        const icons = { sms: '💬', call: '📞', warning: '⚠️', error: '❌', info: 'ℹ️' };
        toast.innerHTML = `
            <span class="toast-icon">${icons[type] || 'ℹ️'}</span>
            <div class="toast-body">
                <div class="toast-title">${title}</div>
                ${message ? `<div class="toast-message">${message}</div>` : ''}
            </div>
            <button class="toast-close" onclick="App.dismissToast(${id})">✕</button>
        `;

        container.appendChild(toast);

        setTimeout(() => this.dismissToast(id), duration);
    },

    dismissToast(id) {
        const el = document.getElementById(`toast-${id}`);
        if (!el) return;
        el.classList.add('fade-out');
        setTimeout(() => el.remove(), 300);
    },

    // ------------------------------------------------------------------
    // API 辅助
    // ------------------------------------------------------------------
    async api(path, options = {}) {
        const res = await fetch(`/api${path}`, {
            headers: { 'Content-Type': 'application/json', ...options.headers },
            ...options,
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({ detail: res.statusText }));
            throw new Error(err.detail || '请求失败');
        }
        return res.json();
    },

    // ------------------------------------------------------------------
    // 工具函数
    // ------------------------------------------------------------------
    formatBytes(bytes) {
        if (bytes === 0) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return (bytes / Math.pow(k, i)).toFixed(1) + ' ' + sizes[i];
    },

    formatTime(isoStr) {
        if (!isoStr) return '-';
        const d = new Date(isoStr);
        if (isNaN(d.getTime())) return isoStr;
        const pad = n => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    },

    signalBarsHtml(csq) {
        const level = csq > 20 ? 4 : csq > 14 ? 3 : csq > 7 ? 2 : csq > 0 ? 1 : 0;
        const cls = level >= 3 ? '' : level >= 1 ? ' weak' : ' none';
        let bars = '';
        for (let i = 1; i <= 4; i++) {
            bars += `<div class="bar${i <= level ? ' active' : ''}"></div>`;
        }
        return `<span class="signal-bars${cls}">${bars}</span>`;
    },

    // 打开模态框
    openModal(title, bodyHtml, footerHtml = '') {
        let overlay = document.getElementById('modal-overlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'modal-overlay';
            overlay.className = 'modal-overlay';
            overlay.innerHTML = `<div class="modal">
                <div class="modal-header"><h3 id="modal-title"></h3><button class="toast-close" onclick="App.closeModal()">✕</button></div>
                <div class="modal-body" id="modal-body"></div>
                <div class="modal-footer" id="modal-footer"></div>
            </div>`;
            document.body.appendChild(overlay);
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) App.closeModal();
            });
        }
        document.getElementById('modal-title').textContent = title;
        document.getElementById('modal-body').innerHTML = bodyHtml;
        document.getElementById('modal-footer').innerHTML = footerHtml;
        overlay.classList.add('active');
    },

    closeModal() {
        const overlay = document.getElementById('modal-overlay');
        if (overlay) overlay.classList.remove('active');
    },
};

// Views 容器 (各视图模块注册到这里)
const Views = {};

// 页面加载完成后初始化
document.addEventListener('DOMContentLoaded', () => App.init());
