/* ═══════════════════════════════════════════════════════════════════
   STATUS MODULE — User status system & idle detection
═══════════════════════════════════════════════════════════════════ */

'use strict';

export function statusMixin(App) {

    App.prototype._setStatus = function (status) {
        if (this._myStatus === status) return;
        this._myStatus = status;
        // Update status button in topbar
        const btn = document.getElementById('myStatusBtn');
        if (btn) {
            btn.className = `media-btn status-${status}`;
            btn.title = `Status: ${status.charAt(0).toUpperCase() + status.slice(1)} (click to change)`;
        }
        // ── Immediately update own dot in sidebar (don't wait for network round-trip) ──
        if (this.config && this.config.uid && this.userList) {
            const ownItem = this.userList.querySelector(`[data-uid="${this.config.uid}"]`);
            if (ownItem) {
                ownItem.dataset.status = status;
                const dot = ownItem.querySelector('.user-status-dot');
                if (dot) dot.className = `user-status-dot user-status-${status}`;
            }
        }
        // ── Immediately update status dot inside profile modal if it's open for self ──
        const profileModal = document.getElementById('profileModal');
        if (profileModal && !profileModal.classList.contains('hidden')) {
            const statusColors = { online: 'var(--green)', idle: 'var(--amber)', dnd: 'var(--red)', invisible: '#555' };
            const statusLabels = { online: 'ONLINE', idle: 'IDLE', dnd: 'DO NOT DISTURB', invisible: 'INVISIBLE (OFFLINE)' };
            const dot = profileModal.querySelector('.modal-status .status-dot');
            const lbl = profileModal.querySelector('#modalStatus');
            if (dot) {
                dot.style.background = statusColors[status] || 'var(--green)';
                dot.style.boxShadow = status === 'online' ? `0 0 8px ${statusColors[status]}` : 'none';
                dot.style.animation = status === 'online' ? '' : 'none';
            }
            if (lbl) lbl.textContent = statusLabels[status] || 'ONLINE';
        }
        // Broadcast via WebSocket if connected, and via Python
        if (this._ws && this._ws.readyState === WebSocket.OPEN) {
            this._wsSend({ type: 'status_update', uid: this.config.uid, status: status });
        }
        eel.py_set_my_status(status)();
        // Auto-mute notifications when DND
        if (status === 'dnd') {
            this._notificationsMuted = true;
            const nb = document.getElementById('notifBtn');
            if (nb) nb.classList.add('notif-muted');
        } else if (status === 'online') {
            this._notificationsMuted = false;
            const nb = document.getElementById('notifBtn');
            if (nb) nb.classList.remove('notif-muted');
        }
    };

    App.prototype._showStatusMenu = function (x, y) {
        const menu = document.getElementById('statusMenu');
        if (!menu) return;
        menu.classList.remove('hidden');
        const vw = window.innerWidth, vh = window.innerHeight;
        menu.style.left = Math.min(x, vw - 200) + 'px';
        menu.style.top = Math.min(y, vh - 170) + 'px';
    };

    App.prototype.onStatusUpdated = function (uid, status) {
        const item = this.userList && this.userList.querySelector(`[data-uid="${uid}"]`);
        if (item) {
            item.dataset.status = status;
            const dot = item.querySelector('.user-status-dot');
            if (dot) {
                dot.className = `user-status-dot user-status-${status}`;
            }
        }
    };

    App.prototype._bindStatusEvents = function () {
        // ── STATUS BUTTON ──
        document.addEventListener('click', (e) => {
            const statusBtn = document.getElementById('myStatusBtn');
            if (statusBtn && e.target.closest('#myStatusBtn')) {
                e.stopPropagation();
                this._showStatusMenu(e.clientX, e.clientY);
            }
        });

        // ── STATUS MENU OPTIONS ──
        document.addEventListener('click', (e) => {
            const opt = e.target.closest('.status-opt');
            if (opt) {
                const status = opt.dataset.status;
                this._setStatus(status);
                const menu = document.getElementById('statusMenu');
                if (menu) menu.classList.add('hidden');
            }
        });

        // ── IDLE DETECTION ──
        const resetActivity = () => {
            this._lastActivity = Date.now();
            if (this._myStatus === 'idle') this._setStatus('online');
        };
        document.addEventListener('mousemove', resetActivity, { passive: true });
        document.addEventListener('keydown', resetActivity, { passive: true });
        setInterval(() => {
            const idleMs = Date.now() - this._lastActivity;
            if (idleMs > 5 * 60 * 1000 && this._myStatus === 'online') {
                this._setStatus('idle');
            }
        }, 30000);
    };
}
