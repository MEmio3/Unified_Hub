/* ═══════════════════════════════════════════════════════════════════
   FULLSCREEN CHAT MODULE — Overlay chat panel for fullscreen streams
═══════════════════════════════════════════════════════════════════ */

'use strict';

export function fsChatMixin(App) {

    App.prototype._fsChatOpen = function () {
        const panel = document.getElementById('fsChatPanel');
        const arrow = document.getElementById('fsChatTabArrow');
        if (!panel) return;
        panel.dataset.open = '1';
        panel.style.transform = 'translateX(0)';
        panel.style.pointerEvents = 'all';
        if (arrow) arrow.textContent = '▶';
        // Scroll to bottom
        const msgs = document.getElementById('fsChatMessages');
        if (msgs) requestAnimationFrame(() => { msgs.scrollTop = msgs.scrollHeight; });
        // Focus the input
        const inp = document.getElementById('fsChatInput');
        if (inp) setTimeout(() => inp.focus(), 260);
    };

    App.prototype._fsChatClose = function () {
        const panel = document.getElementById('fsChatPanel');
        const arrow = document.getElementById('fsChatTabArrow');
        if (!panel) return;
        panel.dataset.open = '0';
        panel.style.transform = 'translateX(100%)';
        panel.style.pointerEvents = 'none';
        if (arrow) arrow.textContent = '◀';
    };

    App.prototype._fsChatToggle = function () {
        const panel = document.getElementById('fsChatPanel');
        if (!panel) return;
        panel.dataset.open === '1' ? this._fsChatClose() : this._fsChatOpen();
    };

    App.prototype._fsChatSend = function () {
        const inp = document.getElementById('fsChatInput');
        if (!inp) return;
        const text = inp.value.trim();
        if (!text) return;
        inp.value = '';
        // Set the main chat input value and call _sendMessage directly
        // (avoids the event-based race from simulated click)
        if (this.chatInput) {
            this.chatInput.value = text;
            this._sendMessage();
        }
    };

    // Mirror a chat message into the fullscreen chat panel
    App.prototype._fsChatAppend = function (nick, msg, isMine, dp, b64_img) {
        const msgs = document.getElementById('fsChatMessages');
        if (!msgs) return;
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;align-items:flex-end;gap:6px;margin-bottom:3px;' + (isMine ? 'flex-direction:row-reverse;' : '');

        // Avatar
        const av = document.createElement('div');
        av.style.cssText = 'width:26px;height:26px;border-radius:50%;flex-shrink:0;overflow:hidden;display:flex;align-items:center;justify-content:center;font-size:0.65rem;font-weight:bold;background:rgba(0,200,83,0.18);color:var(--green);';
        if (dp && dp.length > 50) {
            const src = dp.startsWith('data:') ? dp : 'data:image/jpeg;base64,' + dp;
            av.innerHTML = '<img src="' + src + '" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" />';
        } else {
            av.textContent = (nick || '?')[0].toUpperCase();
        }
        row.appendChild(av);

        // Bubble
        const bubble = document.createElement('div');
        bubble.style.cssText = 'max-width:200px;padding:5px 9px;border-radius:10px;font-size:0.72rem;line-height:1.45;word-break:break-word;' +
            (isMine ? 'background:rgba(0,200,83,0.18);color:var(--green);border-bottom-right-radius:3px;'
                : 'background:rgba(255,255,255,0.07);color:var(--text-primary);border-bottom-left-radius:3px;');
        const ns = document.createElement('span');
        ns.style.cssText = 'display:block;font-family:var(--font-display);font-size:0.46rem;letter-spacing:0.08em;margin-bottom:3px;opacity:0.55;';
        ns.textContent = nick;
        bubble.appendChild(ns);

        if (b64_img && (msg.startsWith('[IMAGE_PREVIEW]') || msg.startsWith('[VIDEO_PREVIEW]'))) {
            const im = document.createElement('img');
            im.src = b64_img;
            im.style.cssText = 'max-width:180px;border-radius:6px;display:block;margin-top:2px;cursor:pointer;';
            if (msg.startsWith('[IMAGE_PREVIEW]')) {
                im.title = 'Click to enlarge';
                im.addEventListener('click', () => { const w = window.open(); if (w) w.document.write('<img src="' + b64_img + '" style="max-width:100%;"/>'); });
                bubble.appendChild(im);
            } else {
                im.style.opacity = '0.85';
                const vl = document.createElement('span');
                vl.style.cssText = 'display:block;font-size:0.6rem;margin-top:2px;opacity:0.7;';
                vl.textContent = 'Video';
                bubble.appendChild(im);
                bubble.appendChild(vl);
            }
        } else if (msg.includes('Shared a file:')) {
            const t = document.createElement('span');
            t.style.color = 'var(--amber)';
            t.textContent = msg;
            bubble.appendChild(t);
        } else {
            bubble.appendChild(document.createTextNode(
                msg.startsWith('[IMAGE_PREVIEW]') ? 'Image' :
                    msg.startsWith('[VIDEO_PREVIEW]') ? 'Video' : msg));
        }
        row.appendChild(bubble);
        msgs.appendChild(row);
        requestAnimationFrame(() => { msgs.scrollTop = msgs.scrollHeight; });
    };

    App.prototype._bindFsChatEvents = function () {
        // Tab toggle button click
        document.addEventListener('click', (e) => {
            if (e.target.closest('#fsChatTab')) {
                this._fsChatToggle();
            }
        });

        // Send / Attach via FS chat panel
        document.addEventListener('click', (e) => {
            if (e.target.closest('#fsChatSend')) { this._fsChatSend(); }
            if (e.target.closest('#fsChatAttach')) {
                const mainAttach = document.getElementById('attachBtn');
                if (mainAttach) mainAttach.click();
            }
        });
        document.addEventListener('keydown', (e) => {
            const fsInput = document.getElementById('fsChatInput');
            if (fsInput && document.activeElement === fsInput && e.key === 'Enter') {
                e.preventDefault(); this._fsChatSend(); return;
            }
            if (fsInput && document.activeElement === fsInput && e.key === 'ArrowRight') {
                e.preventDefault(); fsInput.blur(); this._fsChatClose(); return;
            }
            if (!document.fullscreenElement) return;
            const act = document.activeElement;
            if (act && ['INPUT', 'TEXTAREA'].includes(act.tagName) && act.id !== 'fsChatInput') return;
            if (e.key === 'ArrowLeft') { e.preventDefault(); this._fsChatOpen(); }
            if (e.key === 'ArrowRight') { e.preventDefault(); this._fsChatClose(); }
        });
    };
}
