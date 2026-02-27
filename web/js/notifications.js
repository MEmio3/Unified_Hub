/* ═══════════════════════════════════════════════════════════════════
   NOTIFICATIONS MODULE — Desktop notifications & notification bell
═══════════════════════════════════════════════════════════════════ */

'use strict';

import { playTone } from './utils.js';

export function notificationsMixin(App) {

    App.prototype._initNotifications = function () {
        if ('Notification' in window && Notification.permission === 'default') {
            Notification.requestPermission().catch(() => { });
        }
        // document.hasFocus() always returns true inside the Eel Chrome shell even
        // when minimised, so we maintain our own flag using window blur/focus events.
        window.addEventListener('blur', () => { this._windowFocused = false; });
        window.addEventListener('focus', () => { this._windowFocused = true; });
    };

    App.prototype._notifyNewMessage = function (nick, msg) {
        if (this._notificationsMuted) return;

        // Play audio ping regardless of window focus (unless DND)
        if (this._myStatus !== 'dnd') playTone('message');

        if (this._windowFocused) return;   // only notify when window is actually hidden
        if (this._myStatus === 'dnd') return;
        if ('Notification' in window && Notification.permission === 'granted') {
            // Clean message for notification body
            let body = msg;
            if (msg.startsWith('[IMAGE_PREVIEW]')) body = '📷 Sent an image';
            else if (msg.startsWith('[VIDEO_PREVIEW]')) body = '🎬 Sent a video';
            else if (msg.includes('Shared a file:')) body = '📎 Shared a file';
            if (body.length > 80) body = body.substring(0, 80) + '...';

            try {
                const notif = new Notification(`Unified Hub — ${nick}`, {
                    body: body,
                    icon: '' // app icon could go here
                });
                notif.onclick = () => { window.focus(); notif.close(); };
                setTimeout(() => notif.close(), 6000);
            } catch (e) { }
        }
    };

    App.prototype._bindNotificationEvents = function () {
        // ── NOTIFICATION BELL ──
        const notifBtn = document.getElementById('notifBtn');
        if (notifBtn) {
            notifBtn.addEventListener('click', () => {
                this._notificationsMuted = !this._notificationsMuted;
                notifBtn.classList.toggle('notif-muted', this._notificationsMuted);
                this.showToast('room', this._notificationsMuted ? '🔕 NOTIFICATIONS MUTED' : '🔔 NOTIFICATIONS ON');
            });
        }

        // ── INIT NOTIFICATIONS ──
        this._initNotifications();
    };
}
