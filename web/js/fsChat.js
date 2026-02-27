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
    App.prototype._fsChatAppend = function (uid, nick, msg, isMine, dp, b64_img, msg_id) {
        const msgs = document.getElementById('fsChatMessages');
        if (!msgs) return;
        const row = document.createElement('div');
        row.className = 'msg-group' + (isMine ? ' own' : '');
        row.style.cssText = 'gap:6px;margin-bottom:3px;';

        // Add attributes for context menu and reactions
        if (msg_id) row.dataset.msgId = msg_id;
        row.dataset.msgUid = uid;
        row.dataset.msgText = msg;

        // Right-click context menu (mirrored from chat.js)
        row.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            const menu = document.getElementById('msgContextMenu');
            if (!menu) return;
            this._contextMsgId = row.dataset.msgId || null;
            this._contextMsgText = row.dataset.msgText || '';
            this._contextMsgUid = uid;

            const delItem = document.getElementById('ctx-msg-delete');
            const hasId = row.dataset.msgId && row.dataset.msgId.trim() !== '';
            if (delItem) {
                const canDelete = (row.classList.contains('own') || this.currentRoomIsHost);
                delItem.style.display = (canDelete && hasId) ? 'flex' : 'none';
            }

            const editItem = document.getElementById('ctx-msg-edit');
            const isTextMsg = !msg.startsWith('[IMAGE_PREVIEW]') && !msg.startsWith('[VIDEO_PREVIEW]') && msg.indexOf('Shared a file:') === -1;
            if (editItem) {
                editItem.style.display = (row.classList.contains('own') && hasId && isTextMsg) ? 'flex' : 'none';
            }

            menu.classList.remove('hidden');
            // Z-Index fix for Fullscreen Live Chat - append to fullscreen element if active
            const fsContainer = document.fullscreenElement || document.body;
            fsContainer.appendChild(menu);
            menu.style.position = 'fixed';
            menu.style.zIndex = '999999';

            const vw = window.innerWidth, vh = window.innerHeight;
            menu.style.left = (e.clientX + 160 > vw ? e.clientX - 160 : e.clientX) + 'px';
            menu.style.top = (e.clientY + 120 > vh ? e.clientY - 120 : e.clientY) + 'px';
        });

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

        // Wrapper for bubble and reactions
        const content = document.createElement('div');
        content.className = 'msg-content';
        if (isMine) content.style.alignItems = 'flex-end';

        // Bubble
        const bubble = document.createElement('div');
        bubble.className = 'msg-bubble';
        bubble.style.cssText = 'max-width:200px;font-size:0.72rem;line-height:1.45;word-break:break-word;' +
            (isMine ? 'border-bottom-right-radius:3px;'
                : 'border-bottom-left-radius:3px;');
        const ns = document.createElement('span');
        ns.style.cssText = 'display:block;font-family:var(--font-display);font-size:0.46rem;letter-spacing:0.08em;margin-bottom:3px;opacity:0.55;';
        ns.textContent = nick;
        bubble.appendChild(ns);

        if (msg.startsWith('[IMAGE_PREVIEW]')) {
            const filePath = msg.split('|')[1];
            const imgSrc = b64_img || filePath;
            const im = document.createElement('img');
            im.src = imgSrc;
            im.className = 'msg-image';
            im.style.cssText = 'max-width:180px;border-radius:6px;display:block;margin-top:2px;cursor:pointer;';
            im.title = 'Click to enlarge';
            im.addEventListener('click', () => { this._openLightbox(imgSrc, 'image'); });
            bubble.appendChild(im);
        } else if (msg.startsWith('[VIDEO_PREVIEW]')) {
            const vidPath = msg.split('|')[1];
            const vidSrc = b64_img || vidPath;
            const vid = document.createElement('video');
            vid.src = vidSrc;
            vid.controls = true;
            vid.preload = 'metadata';
            vid.style.cssText = 'max-width:180px;max-height:140px;border-radius:6px;display:block;margin-top:2px;';
            bubble.appendChild(vid);

            // Action row for Zoom and Download
            const actions = document.createElement('div');
            actions.style.cssText = 'display:flex; gap:8px; margin-top:6px;';

            const zoomBtn = document.createElement('button');
            zoomBtn.className = 'msg-download-btn';
            zoomBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>';
            zoomBtn.title = 'Expand Video';
            zoomBtn.addEventListener('click', (e) => { e.stopPropagation(); this._openLightbox(vidSrc, 'video'); });

            const dlBtn = document.createElement('button');
            dlBtn.className = 'msg-download-btn';
            dlBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none"><path d="M12 3v12m0 0l-4-4m4 4l4-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
            dlBtn.title = 'Download';
            dlBtn.addEventListener('click', (e) => { e.stopPropagation(); eel.py_open_file(vidPath)(); });

            actions.appendChild(zoomBtn);
            actions.appendChild(dlBtn);
            bubble.appendChild(actions);
        } else if (msg.includes('Shared a file:')) {
            const t = document.createElement('span');
            t.style.color = 'var(--amber)';
            t.textContent = msg;
            bubble.appendChild(t);
        } else {
            bubble.appendChild(document.createTextNode(msg));
        }
        content.appendChild(bubble);

        // Add Action bar (Emoji Picker)
        const QUICK_EMOJI = ['\ud83d\udc4d', '\u2764\ufe0f', '\ud83d\ude02', '\ud83d\ude2e', '\ud83d\ude22', '\ud83d\udd25'];
        const reactionBar = document.createElement('div');
        reactionBar.className = 'reaction-bar';
        QUICK_EMOJI.forEach(em => {
            const btn = document.createElement('button');
            btn.textContent = em;
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                this._onReaction(msg_id, em);
            });
            reactionBar.appendChild(btn);
        });
        content.appendChild(reactionBar);

        // Reactions container
        const reactionsDiv = document.createElement('div');
        reactionsDiv.className = 'msg-reactions';
        if (msg_id) reactionsDiv.dataset.msgId = msg_id;
        content.appendChild(reactionsDiv);

        row.appendChild(content);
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
