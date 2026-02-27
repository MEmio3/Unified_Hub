/* ═══════════════════════════════════════════════════════════════════
   CHAT MODULE — Send, receive, render messages & message context menu

   UPDATED: Messages now route through the browser's WebSocket when
   connected. Host mode can still use Eel as fallback.
   Client mode sends { type:'chat', uid, nick, msg, msg_id } over WS.
═══════════════════════════════════════════════════════════════════ */

'use strict';

import { escHtml } from './utils.js';

export function chatMixin(App) {

    /* ── Chat-ready gate ──────────────────────────────────────────────
       While _chatReady is false, incoming messages are queued.
       Once _setChatReady() is called, the queue is flushed and
       subsequent messages render immediately.
       ──────────────────────────────────────────────────────────────── */

    App.prototype._clearChat = function () {
        if (this.chatMessages) this.chatMessages.innerHTML = '';
        this._seenMsgIds = new Set();
        this._chatReady = false;
        this._chatQueue = [];
        // Show a loading placeholder
        if (this.chatMessages) {
            const loader = document.createElement('div');
            loader.id = 'chatLoadingPlaceholder';
            loader.className = 'msg-system';
            loader.style.cssText = 'text-align:center;padding:18px 0;opacity:0.55;font-size:0.75rem;letter-spacing:0.06em;';
            loader.textContent = 'Loading chat…';
            this.chatMessages.appendChild(loader);
        }
        // Also clear fullscreen chat messages
        const fsMsgs = document.getElementById('fsChatMessages');
        if (fsMsgs) fsMsgs.innerHTML = '';
    };

    App.prototype._setChatReady = function () {
        if (this._chatReady) return;   // already flushed
        this._chatReady = true;
        // Remove the loading placeholder
        const ph = document.getElementById('chatLoadingPlaceholder');
        if (ph) ph.remove();
        // Flush queued messages
        if (this._chatQueue && this._chatQueue.length) {
            this._chatQueue.forEach(args => this.onChatReceived(...args));
        }
        this._chatQueue = [];
    };

    App.prototype._sendMessage = function () {
        const text = this.chatInput.value.trim();
        if (!text) return;
        this.chatInput.value = '';

        // Generate a unique message ID for dedup + deletion
        const msgId = this.config.uid + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);

        // Optimistic local render (show immediately, don't wait for server echo)
        this.onChatReceived(
            this.config.uid,
            this.config.nickname,
            text,
            this.config.dp_dataurl || '',
            '',
            msgId
        );

        // Route through WebSocket if connected, else fall back to Eel
        if (this._ws && this._ws.readyState === WebSocket.OPEN) {
            this._wsSend({
                type: 'chat',
                uid: this.config.uid,
                nick: this.config.nickname,
                msg: text,
                msg_id: msgId,
                dp: this.config.dp_dataurl || '',
            });
        } else {
            eel.py_send_chat(text, msgId)();
        }
    };

    App.prototype.onChatReceived = function (uid, nick, msg, dp, b64_img, msg_id) {
        if (uid === "SYSTEM") {
            this.onSystemMessage(msg);
            return;
        }

        // ── Chat-ready gate: queue if not ready yet ──
        if (!this._chatReady) {
            if (!this._chatQueue) this._chatQueue = [];
            this._chatQueue.push([uid, nick, msg, dp, b64_img, msg_id]);
            return;
        }

        // ── Dedup guard: skip if we already rendered this msg_id ──
        if (msg_id) {
            if (!this._seenMsgIds) this._seenMsgIds = new Set();
            if (this._seenMsgIds.has(msg_id)) return;   // already shown
            this._seenMsgIds.add(msg_id);
            // Cap the set so it doesn't grow forever
            if (this._seenMsgIds.size > 500) {
                const first = this._seenMsgIds.values().next().value;
                this._seenMsgIds.delete(first);
            }
        }

        if (nick === "Someone" || !nick) {
            if (uid === this.config.uid) {
                nick = this.config.nickname;
                dp = this.config.dp_dataurl;
            } else {
                const item = this.userList.querySelector(`[data-uid="${uid}"]`);
                if (item) {
                    const nickEl = item.querySelector('.user-nick');
                    if (nickEl) nick = nickEl.textContent.replace(' ✦', '');
                    const imgEl = item.querySelector('.user-avatar img');
                    if (imgEl) dp = imgEl.src;
                }
            }
        }

        // Detect if this message mentions our username
        const myNick = (this.config.nickname || '').toLowerCase();
        const isMention = uid !== this.config.uid &&
            uid !== 'SYSTEM' &&
            myNick.length > 0 &&
            msg.toLowerCase().includes('@' + myNick);

        // Fire appropriate notification
        if (uid !== this.config.uid && uid !== 'SYSTEM') {
            if (isMention) this._notifyMention(nick, msg);
            else this._notifyNewMessage(nick, msg);
        }

        const isMine = uid === this.config.uid;
        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const group = document.createElement('div');
        group.className = `msg-group${isMine ? ' own' : ''}`;
        if (msg_id) group.dataset.msgId = msg_id;
        group.dataset.msgUid = uid;
        group.dataset.msgText = msg; // for copy

        // Right-click context menu on messages
        group.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            const menu = document.getElementById('msgContextMenu');
            if (!menu) return;
            this._contextMsgId = group.dataset.msgId || null;
            this._contextMsgText = group.dataset.msgText || '';
            this._contextMsgUid = uid;

            const hasId = this._contextMsgId && this._contextMsgId.trim() !== '';

            // Show delete for own messages OR if host
            const delItem = document.getElementById('ctx-msg-delete');
            if (delItem) {
                const canDelete = (uid === this.config.uid || this.currentRoomIsHost);
                delItem.style.display = (canDelete && hasId) ? 'flex' : 'none';
            }

            // Show edit only for own text messages (not images/files)
            const editItem = document.getElementById('ctx-msg-edit');
            const isTextMsg = !msg.startsWith('[IMAGE_PREVIEW]') && !msg.startsWith('[VIDEO_PREVIEW]') && msg.indexOf('Shared a file:') === -1;
            if (editItem) {
                editItem.style.display = (uid === this.config.uid && hasId && isTextMsg) ? 'flex' : 'none';
            }

            menu.classList.remove('hidden');
            const vw = window.innerWidth, vh = window.innerHeight;
            menu.style.left = (e.clientX + 160 > vw ? e.clientX - 160 : e.clientX) + 'px';
            menu.style.top = (e.clientY + 120 > vh ? e.clientY - 120 : e.clientY) + 'px';
        });

        const avatarEl = document.createElement('div');
        avatarEl.className = 'msg-avatar';
        avatarEl.style.cursor = 'pointer';

        if (dp && dp.length > 100) {
            const src = dp.startsWith('data:') ? dp : 'data:image/jpeg;base64,' + dp;
            avatarEl.innerHTML = `<img src="${src}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" />`;
        } else {
            avatarEl.textContent = nick[0].toUpperCase();
        }

        // CLICK logic for Chat Message Profile Pictures
        avatarEl.addEventListener('click', (e) => {
            const rect = avatarEl.getBoundingClientRect();
            this._openProfileModal(uid, rect.right + 15, rect.top);
        });

        const content = document.createElement('div');
        content.className = 'msg-content';
        content.innerHTML = `<div class="msg-header"><span class="msg-nick">${escHtml(nick)}</span><span class="msg-time">${time}</span></div>`;

        let bodyEl = document.createElement('div');
        const DL_SVG = '<svg viewBox="0 0 24 24" fill="none"><path d="M12 3v12m0 0l-4-4m4 4l4-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

        if (msg.startsWith('[IMAGE_PREVIEW]|')) {
            const filePath = msg.split('|')[1];
            const imgSrc = b64_img || filePath;
            bodyEl.className = 'msg-bubble';
            const imgTag = document.createElement('img');
            imgTag.className = 'msg-image';
            imgTag.src = imgSrc;
            imgTag.style.cssText = 'margin-top:6px;cursor:pointer;';
            imgTag.addEventListener('click', () => this._openLightbox(imgSrc, 'image'));
            bodyEl.appendChild(imgTag);
            const dlBtn = document.createElement('button');
            dlBtn.className = 'msg-download-btn';
            dlBtn.innerHTML = DL_SVG;
            dlBtn.title = 'Download';
            dlBtn.addEventListener('click', (e) => { e.stopPropagation(); eel.py_open_file(filePath)(); });
            bodyEl.appendChild(dlBtn);
        } else if (msg.startsWith('[VIDEO_PREVIEW]|')) {
            const vidPath = msg.split('|')[1];
            const vidSrc = b64_img || vidPath;
            bodyEl.className = 'msg-bubble';
            const vid = document.createElement('video');
            vid.className = 'msg-image';
            vid.src = vidSrc;
            vid.controls = true;
            vid.preload = 'metadata';
            vid.style.cssText = 'max-width:260px;max-height:220px;border-radius:var(--radius-md);border:1px solid var(--border);margin-top:6px;display:block;';
            bodyEl.appendChild(vid);

            const actions = document.createElement('div');
            actions.style.cssText = 'display:flex; gap:8px; margin-top:6px;';

            const zoomBtn = document.createElement('button');
            zoomBtn.className = 'msg-download-btn';
            zoomBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>';
            zoomBtn.title = 'Expand Video';
            zoomBtn.addEventListener('click', (e) => { e.stopPropagation(); this._openLightbox(vidSrc, 'video'); });

            const dlBtn = document.createElement('button');
            dlBtn.className = 'msg-download-btn';
            dlBtn.innerHTML = DL_SVG;
            dlBtn.title = 'Download';
            dlBtn.addEventListener('click', (e) => { e.stopPropagation(); eel.py_open_file(vidPath)(); });

            actions.appendChild(zoomBtn);
            actions.appendChild(dlBtn);
            bodyEl.appendChild(actions);
        } else if (msg.indexOf('Shared a file:') !== -1) {
            bodyEl.className = 'msg-bubble';
            bodyEl.innerHTML = msg;
            bodyEl.style.color = 'var(--amber)';
            const dlBtn = document.createElement('button');
            dlBtn.className = 'msg-download-btn';
            dlBtn.innerHTML = DL_SVG;
            dlBtn.title = 'Download';
            const fnMatch = msg.match(/'(.+)'/);
            if (fnMatch) dlBtn.addEventListener('click', () => eel.py_open_file(fnMatch[1])());
            bodyEl.appendChild(dlBtn);
        } else {
            bodyEl.className = 'msg-bubble';
            const myNick2 = (this.config.nickname || '').toLowerCase();
            const highlighted = escHtml(msg).replace(
                /(@[\w-\uffff]+)/g,
                (m) => {
                    const isSelfMention = myNick2.length > 0 &&
                        m.toLowerCase() === '@' + myNick2;
                    return '<span class="mention-tag' + (isSelfMention ? ' mention-me' : '') + '">' + m + '</span>';
                }
            );
            bodyEl.innerHTML = highlighted;
            if (isMention) bodyEl.classList.add('mention-highlight');
        }

        // ── Reaction bar (inside .msg-content for hover) ──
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

        // ── Reactions container (pills) ──
        const reactionsEl = document.createElement('div');
        reactionsEl.className = 'msg-reactions';
        reactionsEl.dataset.msgId = msg_id;

        // ── Status row (ticks / seen dots) — own messages only ──
        const statusEl = document.createElement('div');
        statusEl.className = 'msg-status';
        if (isMine && msg_id) {
            statusEl.innerHTML = '<span class="msg-tick">\u2713</span>';
            statusEl.dataset.msgId = msg_id;
        }

        content.appendChild(bodyEl);
        content.appendChild(reactionBar);
        content.appendChild(reactionsEl);
        if (isMine) content.appendChild(statusEl);
        group.appendChild(avatarEl);
        group.appendChild(content);
        this.chatMessages.appendChild(group);

        requestAnimationFrame(() => {
            this.chatMessages.scrollTop = this.chatMessages.scrollHeight;
        });

        // ── IntersectionObserver: mark as seen when scrolled into view ──
        if (!isMine && msg_id && this._ws && this._ws.readyState === WebSocket.OPEN) {
            if (!this._seenObserver) {
                this._seenObserver = new IntersectionObserver((entries) => {
                    entries.forEach(entry => {
                        if (entry.isIntersecting) {
                            const id = entry.target.dataset.msgId;
                            if (id && this._ws && this._ws.readyState === WebSocket.OPEN) {
                                this._wsSend({ type: 'msg_seen', msg_id: id });
                            }
                            this._seenObserver.unobserve(entry.target);
                        }
                    });
                }, { root: this.chatMessages, threshold: 0.5 });
            }
            this._seenObserver.observe(group);
        }

        // Mirror to fullscreen chat panel
        this._fsChatAppend(uid, nick, msg, isMine, dp, b64_img, msg_id);
    };

    App.prototype.onSystemMessage = function (msg, isHTML = false) {
        if (msg.startsWith("Connection rejected")) {
            clearTimeout(this.joinTimeout);
            this.loadingOverlay.classList.add('hidden');
            this.showToast('home', 'CONNECTION REJECTED', true);
            return null;
        }

        const el = document.createElement('div');
        el.className = 'msg-system';
        if (isHTML) el.innerHTML = msg;
        else el.textContent = msg;

        this.chatMessages.appendChild(el);
        requestAnimationFrame(() => { this.chatMessages.scrollTop = this.chatMessages.scrollHeight; });
        return el;
    };

    // ─── MESSAGE DELETION ───────────────────────────────────────────────────────
    App.prototype.onMessageDeleted = function (msg_id) {
        const els = document.querySelectorAll(`[data-msg-id="${msg_id}"]`);
        els.forEach(el => {
            if (el.classList.contains('msg-group')) {
                el.classList.add('deleting');
                setTimeout(() => el.remove(), 220);
            }
        });
    };

    App.prototype._bindChatEvents = function () {
        this.sendBtn.addEventListener('click', () => this._sendMessage());
        this.chatInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { this._mentionClose(); this._sendMessage(); return; }
            if (e.key === 'Escape') { this._mentionClose(); return; }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                const drop = document.getElementById('mentionDropdown');
                if (drop && drop.style.display !== 'none') {
                    e.preventDefault();
                    const items = drop.querySelectorAll('.mention-option');
                    let idx = Array.from(items).findIndex(i => i.classList.contains('focused'));
                    items.forEach(i => i.classList.remove('focused'));
                    idx = e.key === 'ArrowDown' ? Math.min(idx + 1, items.length - 1)
                        : Math.max(idx - 1, 0);
                    if (items[idx]) { items[idx].classList.add('focused'); items[idx].scrollIntoView({ block: 'nearest' }); }
                }
                return;
            }
            if (e.key === 'Tab') {
                const drop = document.getElementById('mentionDropdown');
                if (drop && drop.style.display !== 'none') {
                    e.preventDefault();
                    const focused = drop.querySelector('.mention-option.focused') || drop.querySelector('.mention-option');
                    if (focused) focused.click();
                }
            }
        });
        this.chatInput.addEventListener('input', (e) => this._mentionOnInput(e, this.chatInput));

        this.attachBtn.addEventListener('click', () => {
            eel.py_attach_file()((result) => {
                if (!result) return;
                const { type, path, filename, b64 } = result;
                let msg;
                if (type === 'image') msg = '[IMAGE_PREVIEW]|' + path;
                else if (type === 'video') msg = '[VIDEO_PREVIEW]|' + path + '|';
                else msg = '\ud83d\udcce Shared a file: \'' + filename + '\'';
                // Generate msg_id so reactions/delete/ticks work on file messages
                const msgId = this.config.uid + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
                this.onChatReceived(
                    this.config.uid,
                    this.config.nickname,
                    msg,
                    this.config.dp_dataurl || '',
                    b64 || '',
                    msgId
                );
                // Send through WS
                if (this._ws && this._ws.readyState === WebSocket.OPEN) {
                    this._wsSend({
                        type: 'chat', uid: this.config.uid,
                        nick: this.config.nickname, msg: msg,
                        msg_id: msgId, dp: this.config.dp_dataurl || '',
                        b64_img: b64 || '',
                    });
                }
            });
        });

        // ── MESSAGE CONTEXT MENU ──
        const ctxMsgDelete = document.getElementById('ctx-msg-delete');
        const ctxMsgCopy = document.getElementById('ctx-msg-copy');
        if (ctxMsgDelete) {
            ctxMsgDelete.addEventListener('click', () => {
                if (this._contextMsgId) {
                    // Route delete through WS if connected
                    if (this._ws && this._ws.readyState === WebSocket.OPEN) {
                        this._wsSend({ type: 'delete_msg', msg_id: this._contextMsgId });
                    } else {
                        eel.py_delete_message(this._contextMsgId)();
                    }
                    // Optimistic local removal
                    this.onMessageDeleted(this._contextMsgId);
                }
                const menu = document.getElementById('msgContextMenu');
                if (menu) menu.classList.add('hidden');
                this._contextMsgId = null;
            });
        }
        if (ctxMsgCopy) {
            ctxMsgCopy.addEventListener('click', () => {
                if (this._contextMsgText) {
                    navigator.clipboard.writeText(this._contextMsgText).catch(() => { });
                    this.showToast('room', 'COPIED TO CLIPBOARD');
                }
                const menu = document.getElementById('msgContextMenu');
                if (menu) menu.classList.add('hidden');
            });
        }

        // ── EDIT MESSAGE ──
        const ctxMsgEdit = document.getElementById('ctx-msg-edit');
        if (ctxMsgEdit) {
            ctxMsgEdit.addEventListener('click', () => {
                const menu = document.getElementById('msgContextMenu');
                if (menu) menu.classList.add('hidden');
                if (this._contextMsgId && this._contextMsgText) {
                    this._startEditMessage(this._contextMsgId, this._contextMsgText);
                }
            });
        }
    };

    /* ───────────────────────────────────────────────────────────────────
       LIGHTBOX — inline image / video viewer
       ─────────────────────────────────────────────────────────────────── */

    App.prototype._openLightbox = function (src, type) {
        const old = document.querySelector('.media-lightbox');
        if (old) old.remove();
        const overlay = document.createElement('div');
        overlay.className = 'media-lightbox';

        // Z-Index / Fullscreen Fix
        const fsContainer = document.fullscreenElement || document.body;

        const cleanup = () => { overlay.remove(); document.removeEventListener('keydown', onEsc); };
        const onEsc = (e) => { if (e.key === 'Escape') cleanup(); };
        document.addEventListener('keydown', onEsc);
        overlay.addEventListener('click', (e) => {
            if (e.target.tagName !== 'IMG' && e.target.tagName !== 'VIDEO' && !e.target.closest('.lb-download')) cleanup();
        });

        // Handle both Video and Image types
        if (type === 'video') {
            const vid = document.createElement('video');
            vid.src = src;
            vid.controls = true;
            vid.autoplay = true;
            vid.style.cssText = 'max-width:90vw;max-height:80vh;border-radius:var(--radius-md);border:1px solid var(--border);';
            overlay.appendChild(vid);
        } else {
            const img = document.createElement('img');
            img.src = src;
            overlay.appendChild(img);
        }

        // Download button
        const dlBtn = document.createElement('button');
        dlBtn.className = 'lb-download';
        dlBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none"><path d="M12 3v12m0 0l-4-4m4 4l4-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg> DOWNLOAD';
        dlBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (typeof eel !== 'undefined') eel.py_open_file(src)();
        });
        overlay.appendChild(dlBtn);

        fsContainer.appendChild(overlay);
    };

    /* ───────────────────────────────────────────────────────────────────
       EDIT MESSAGE — inline editing
       ─────────────────────────────────────────────────────────────────── */

    App.prototype._startEditMessage = function (msgId, oldText) {
        // Query BOTH main chat and fsChat messages
        const groups = document.querySelectorAll('.msg-group[data-msg-id="' + msgId + '"]');
        if (!groups || groups.length === 0) return;

        // We will track state across all bubbles edited (Main + fsChat)
        let finished = false;

        groups.forEach(group => {
            const bubble = group.querySelector('.msg-bubble');
            if (!bubble) return;

            // Replace bubble content with an input
            const originalHtml = bubble.innerHTML;
            const input = document.createElement('input');
            input.type = 'text';
            input.className = 'chat-text-input';
            input.value = oldText;
            input.style.cssText = 'width:100%;font-size:0.82rem;padding:6px 10px;';
            bubble.innerHTML = '';
            bubble.appendChild(input);
            input.focus();
            input.select();

            const finish = (save) => {
                if (finished) return;
                finished = true;

                if (save) {
                    const newText = input.value.trim();
                    if (newText && newText !== oldText) {
                        // Send edit to server (only once total, not per-bubble)
                        if (this._ws && this._ws.readyState === WebSocket.OPEN) {
                            this._wsSend({ type: 'msg_edit', msg_id: msgId, new_msg: newText });
                        } else {
                            eel.py_edit_message(msgId, newText)();
                        }
                        // Optimistic local update natively via the unified handler
                        this._onMsgEdited(msgId, newText);
                    } else {
                        // Revert all modified bubbles
                        groups.forEach(g => {
                            const b = g.querySelector('.msg-bubble');
                            if (b) b.innerHTML = originalHtml;
                        });
                    }
                } else {
                    // Revert all modified bubbles
                    groups.forEach(g => {
                        const b = g.querySelector('.msg-bubble');
                        if (b) b.innerHTML = originalHtml;
                    });
                }
            };

            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') { e.preventDefault(); finish(true); }
                if (e.key === 'Escape') { e.preventDefault(); finish(false); }
            });
            input.addEventListener('blur', () => { setTimeout(() => finish(false), 100); });
        });
    };

    App.prototype._onMsgEdited = function (msgId, newText) {
        const groups = document.querySelectorAll(`.msg-group[data-msg-id="${msgId}"]`);
        if (!groups || groups.length === 0) return;

        groups.forEach(group => {
            const bubble = group.querySelector('.msg-bubble');
            if (!bubble) return;

            bubble.innerHTML = escHtml(newText);
            group.dataset.msgText = newText;

            if (!bubble.querySelector('.edited-tag')) {
                const tag = document.createElement('span');
                tag.className = 'edited-tag';
                tag.style.cssText = 'font-size:0.55rem;color:var(--text-muted);margin-left:6px;font-style:italic;';
                tag.textContent = '(edited)';
                bubble.appendChild(tag);
            }
        });
    };

    /* ───────────────────────────────────────────────────────────────────
       REACTIONS — send / render
       ─────────────────────────────────────────────────────────────────── */

    App.prototype._onReaction = function (msgId, emoji) {
        if (!msgId || !emoji) return;
        if (!this._myReactions) this._myReactions = {};
        if (!this._myReactions[msgId]) this._myReactions[msgId] = new Set();
        const action = this._myReactions[msgId].has(emoji) ? 'remove' : 'add';
        if (action === 'add') this._myReactions[msgId].add(emoji);
        else this._myReactions[msgId].delete(emoji);
        if (this._ws && this._ws.readyState === WebSocket.OPEN) {
            this._wsSend({ type: 'msg_react', msg_id: msgId, emoji, action });
        } else if (typeof eel !== 'undefined') {
            // Host-only fallback: route reaction through Python → network.py
            eel.py_react_message(msgId, emoji, action)();
        }
    };

    App.prototype._onMsgDelivered = function (msgId) {
        const statusEl = this.chatMessages.querySelector('.msg-status[data-msg-id="' + msgId + '"]');
        if (!statusEl) return;
        const tick = statusEl.querySelector('.msg-tick');
        if (tick) {
            tick.textContent = '\u2713\u2713';
            tick.classList.add('delivered');
        }
    };

    App.prototype._onMsgSeen = function (msgId, seenList) {
        const statusEl = this.chatMessages.querySelector('.msg-status[data-msg-id="' + msgId + '"]');
        if (!statusEl) return;
        const oldDots = statusEl.querySelector('.msg-seen-dots');
        if (oldDots) oldDots.remove();
        const viewers = seenList.filter(v => v.uid !== this.config.uid);
        if (!viewers.length) return;
        const tick = statusEl.querySelector('.msg-tick');
        if (tick) tick.remove();
        const dotsEl = document.createElement('div');
        dotsEl.className = 'msg-seen-dots';
        dotsEl.title = viewers.map(v => v.nick).join(', ');
        const maxDots = 4;
        viewers.slice(0, maxDots).forEach(v => {
            const dot = document.createElement('div');
            dot.className = 'msg-seen-dot';
            if (v.dp && v.dp.length > 20) {
                const src = v.dp.startsWith('data:') ? v.dp : 'data:image/jpeg;base64,' + v.dp;
                dot.innerHTML = '<img src="' + src + '" />';
            } else {
                dot.textContent = (v.nick || '?')[0].toUpperCase();
            }
            dotsEl.appendChild(dot);
        });
        if (viewers.length > maxDots) {
            const overflow = document.createElement('div');
            overflow.className = 'msg-seen-dot overflow';
            overflow.textContent = '+' + (viewers.length - maxDots);
            dotsEl.appendChild(overflow);
        }
        dotsEl.addEventListener('click', () => this._openSeenModal(msgId, viewers));
        statusEl.appendChild(dotsEl);
    };

    App.prototype._onMsgReact = function (msgId, reactions) {
        // Find ALL matching .msg-group elements (main chat + stream chat)
        const groups = document.querySelectorAll(`.msg-group[data-msg-id="${msgId}"]`);
        if (!groups || groups.length === 0) return;

        groups.forEach(group => {
            let container = group.querySelector('.msg-reactions');
            if (!container) return;
            container.innerHTML = '';
            if (!this._myReactions) this._myReactions = {};
            this._myReactions[msgId] = new Set(); // Reset based on server truth

            for (const [emoji, users] of Object.entries(reactions)) {
                if (!users.length) continue;
                const pill = document.createElement('div');
                pill.className = 'reaction-pill';
                const isOwn = users.some(u => u.uid === this.config.uid);
                if (isOwn) {
                    pill.classList.add('own');
                    this._myReactions[msgId].add(emoji);
                }
                pill.innerHTML = '<span class="emoji">' + emoji + '</span><span class="count">' + users.length + '</span>';
                pill.addEventListener('click', () => this._onReaction(msgId, emoji));
                pill.title = users.map(u => u.nick).join(', ');
                container.appendChild(pill);
            }
        });
    };

    App.prototype._openSeenModal = function (msgId, viewers) {
        const old = document.querySelector('.seen-modal-overlay');
        if (old) old.remove();
        const overlay = document.createElement('div');
        overlay.className = 'seen-modal-overlay';
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) overlay.remove();
        });
        const modal = document.createElement('div');
        modal.className = 'seen-modal';
        modal.innerHTML = '<h3>SEEN BY</h3>';
        viewers.forEach(v => {
            const item = document.createElement('div');
            item.className = 'seen-modal-item';
            let imgHtml = '';
            if (v.dp && v.dp.length > 20) {
                const src = v.dp.startsWith('data:') ? v.dp : 'data:image/jpeg;base64,' + v.dp;
                imgHtml = '<img src="' + src + '" />';
            } else {
                imgHtml = '<div style="width:24px;height:24px;border-radius:50%;background:var(--green-dim);display:flex;align-items:center;justify-content:center;font-size:0.5rem;color:var(--green);font-weight:700">' + (v.nick || '?')[0].toUpperCase() + '</div>';
            }
            item.innerHTML = imgHtml + '<span class="nick">' + (v.nick || '?') + '</span>';
            modal.appendChild(item);
        });
        overlay.appendChild(modal);
        document.body.appendChild(overlay);
    };
}
