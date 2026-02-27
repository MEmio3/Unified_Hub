/* ═══════════════════════════════════════════════════════════════════
   WS CLIENT MODULE — Browser WebSocket connection to the Host SFU
   ═════════════════════════════════════════════════════════════════

   HOST browser  → connects to ws://localhost:<port>
   CLIENT browser → connects to ws://<host_ip>:<port>

   All text-chat, user-list, profile, file, status, and control
   messages travel as JSON over this single reliable channel.

   WebRTC signalling (offer/answer/ICE) also piggybacks on this WS.
═══════════════════════════════════════════════════════════════════ */

'use strict';

export function wsClientMixin(App) {

    /* ────────────────────────────────────────────────────────────────
       CONNECT
       url  : "ws://host_ip:port"
       opts : { uid, nick, password, dp, bio, isHost }
       ──────────────────────────────────────────────────────────────── */
    App.prototype._wsConnect = function (url, opts) {
        // Tear down any previous connection
        this._wsDisconnect();

        this._wsUrl = url;
        this._wsOpts = opts || {};
        this._wsReconnectAttempts = 0;
        this._wsMaxReconnects = 5;
        this._wsReconnectDelay = 1500;          // ms, doubles on each retry
        this._wsManualClose = false;
        this._wsHeartbeatId = null;

        this._wsDoConnect();
    };

    /* ── internal: open the socket ────────────────────────────────── */
    App.prototype._wsDoConnect = function () {
        if (!this._wsUrl) return;

        try {
            this._ws = new WebSocket(this._wsUrl);
        } catch (e) {
            console.error('[WS] Failed to create WebSocket:', e);
            this.showToast('home', 'WEBSOCKET ERROR', true);
            return;
        }

        this._ws.onopen = () => {
            console.log('[WS] Connected to', this._wsUrl);
            this._wsReconnectAttempts = 0;

            // Send JOIN immediately
            const o = this._wsOpts;
            this._wsSend({
                type: 'join',
                uid: o.uid || this.config.uid,
                nick: o.nick || this.config.nickname,
                password: o.password || '',
                dp: o.dp || '',
                bio: o.bio || this.config.bio || '',
            });

            // Start heartbeat (every 15 s)
            this._wsStartHeartbeat();
        };

        this._ws.onmessage = (event) => {
            this._wsOnMessage(event);
        };

        this._ws.onclose = (event) => {
            console.log('[WS] Closed:', event.code, event.reason);
            this._wsStopHeartbeat();

            if (!this._wsManualClose) {
                this._wsAutoReconnect();
            }
        };

        this._ws.onerror = (err) => {
            console.error('[WS] Error:', err);
        };
    };

    /* ────────────────────────────────────────────────────────────────
       SEND — fire-and-forget JSON over the WebSocket
       ──────────────────────────────────────────────────────────────── */
    App.prototype._wsSend = function (obj) {
        if (this._ws && this._ws.readyState === WebSocket.OPEN) {
            this._ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj));
        }
    };

    /* ────────────────────────────────────────────────────────────────
       DISCONNECT
       ──────────────────────────────────────────────────────────────── */
    App.prototype._wsDisconnect = function () {
        this._wsManualClose = true;
        this._wsStopHeartbeat();
        if (this._ws) {
            try { this._ws.close(1000, 'Client disconnect'); } catch (e) { }
            this._ws = null;
        }
    };

    /* ────────────────────────────────────────────────────────────────
       HEARTBEAT — keeps the connection alive behind NATs & proxies
       ──────────────────────────────────────────────────────────────── */
    App.prototype._wsStartHeartbeat = function () {
        this._wsStopHeartbeat();
        this._wsHeartbeatId = setInterval(() => {
            this._wsSend({ type: 'beat' });
        }, 15000);
    };

    App.prototype._wsStopHeartbeat = function () {
        if (this._wsHeartbeatId) {
            clearInterval(this._wsHeartbeatId);
            this._wsHeartbeatId = null;
        }
    };

    /* ────────────────────────────────────────────────────────────────
       AUTO-RECONNECT — exponential backoff, max 5 attempts
       ──────────────────────────────────────────────────────────────── */
    App.prototype._wsAutoReconnect = function () {
        if (this._wsReconnectAttempts >= this._wsMaxReconnects) {
            console.warn('[WS] Max reconnect attempts reached.');
            this.onSystemMessage('⚠️ Lost connection to host. Please rejoin.');
            return;
        }
        this._wsReconnectAttempts++;
        const delay = this._wsReconnectDelay * Math.pow(2, this._wsReconnectAttempts - 1);
        console.log(`[WS] Reconnecting in ${delay}ms (attempt ${this._wsReconnectAttempts})…`);
        setTimeout(() => {
            if (!this._wsManualClose) { this._wsDoConnect(); }
        }, delay);
    };

    /* ════════════════════════════════════════════════════════════════
       MESSAGE DISPATCHER
       ════════════════════════════════════════════════════════════════ */
    App.prototype._wsOnMessage = function (event) {
        let msg;
        try { msg = JSON.parse(event.data); } catch (e) { return; }

        const t = msg.type;

        // ── Room lifecycle ─────────────────────────────────────────
        if (t === 'accepted') { this._wsOnAccepted(msg); return; }
        if (t === 'rejected') { this._wsOnRejected(msg); return; }
        if (t === 'host_shutdown') { this._wsOnHostShutdown(); return; }

        // ── Chat ───────────────────────────────────────────────────────
        if (t === 'chat') { this._wsOnChat(msg); return; }
        if (t === 'delete_msg') { this._wsOnDeleteMsg(msg); return; }
        if (t === 'file') { this._wsOnFile(msg); return; }
        if (t === 'msg_delivered') { this._onMsgDelivered(msg.msg_id); return; }
        if (t === 'msg_seen') { this._onMsgSeen(msg.msg_id, msg.seen_by || []); return; }
        if (t === 'msg_react') { this._onMsgReact(msg.msg_id, msg.reactions || {}); return; }
        if (t === 'msg_edit') { this._onMsgEdited(msg.msg_id, msg.new_msg); return; }

        // ── Users ──────────────────────────────────────────────────
        if (t === 'user_list') { this._wsOnUserList(msg); return; }
        if (t === 'profile_update') { this._wsOnProfileUpdate(msg); return; }
        if (t === 'status_update') { this._wsOnStatusUpdate(msg); return; }

        // ── Streaming ──────────────────────────────────────────────
        if (t === 'stream_start') { this._wsOnStreamEvent(msg, true); return; }
        if (t === 'stream_stop') { this._wsOnStreamEvent(msg, false); return; }
        if (t === 'stream_frame') { this._wsOnStreamFrame(msg); return; }

        // ── WebRTC signalling ──────────────────────────────────────
        if (t === 'webrtc_answer') { this._rtcOnAnswer(msg); return; }
        if (t === 'webrtc_renegotiate') { this._rtcOnRenegotiate(msg); return; }

        // ── Secondary host ─────────────────────────────────────────
        if (t === 'you_are_secondary') { this._wsOnSecondaryPrompt(); return; }
        if (t === 'you_are_secondary_candidate') { this._wsOnSecondaryPrompt(); return; }
        if (t === 'migrate') { this._wsOnMigrate(msg); return; }

        // ── Misc ───────────────────────────────────────────────────
        if (t === 'pong') { /* heartbeat ack — nothing to do */ return; }
        if (t === 'error') { console.warn('[WS] Server error:', msg.msg); return; }
    };

    /* ════════════════════════════════════════════════════════════════
       HANDLER — ACCEPTED  (room join successful)
       ════════════════════════════════════════════════════════════════ */
    App.prototype._wsOnAccepted = function (msg) {
        const code = msg.room_code || '';
        const name = msg.room_name || '';
        const limit = msg.file_size_limit_mb || 10;
        const history = msg.history || [];
        const secHost = msg.sec_host_uid || '';

        console.log(`[WS] Accepted → Room: ${name} (${code})`);

        // Clear join-timeout spinner if present
        if (this.joinTimeout) {
            clearTimeout(this.joinTimeout);
            this.joinTimeout = null;
        }
        if (this.loadingOverlay) this.loadingOverlay.classList.add('hidden');

        // Store room info
        this._wsRoomCode = code;
        this._wsRoomName = name;
        this._wsFileLimit = limit;
        this._wsSecHostUid = secHost;

        // For HOST: history was already loaded via Eel (_build_history),
        // so we only mark chat as ready (do NOT replay history again).
        if (this.currentRoomIsHost) {
            this._setChatReady();
        } else {
            // For clients — enter the room screen
            this._clearChat();
            this.userList.innerHTML = '';
            this.originalNicks = {};
            this._enterRoom(name, code, false, this._textOnlyMode || false);

            // Mark chat as ready before replaying so reactions find their DOM containers
            this._setChatReady();

            // Replay chat history
            history.forEach(m => {
                this.onChatReceived(
                    m.uid, m.nick, m.msg,
                    m.dp || '', m.b64_img || '', m.msg_id || ''
                );
                if (m.msg_id && m.reactions && Object.keys(m.reactions).length > 0) {
                    this._onMsgReact(m.msg_id, m.reactions);
                }
            });

            // Save to recent channels
            const ip = this.joinIP ? this.joinIP.value : '';
            const port = this.joinPort ? this.joinPort.value : '';
            const pwd = this.joinPassword ? this.joinPassword.value : '';
            if (ip && port) {
                this._saveCurrentChannel(name, port, pwd, code, 'join');
            }
        }

        // Start WebRTC (voice) unless text-only — runs for BOTH host and client
        if (!this._textOnlyMode && typeof this._rtcConnect === 'function') {
            this._rtcConnect();
        }
    };

    /* ════════════════════════════════════════════════════════════════
       HANDLER — REJECTED
       ════════════════════════════════════════════════════════════════ */
    App.prototype._wsOnRejected = function (msg) {
        const reason = msg.reason || 'Connection rejected.';
        console.warn('[WS] Rejected:', reason);

        if (this.joinTimeout) {
            clearTimeout(this.joinTimeout);
            this.joinTimeout = null;
        }
        if (this.loadingOverlay) this.loadingOverlay.classList.add('hidden');

        this.onSystemMessage('❌ ' + reason);
        this.showToast('home', reason, true);
        this._wsDisconnect();
    };

    /* ════════════════════════════════════════════════════════════════
       HANDLER — HOST SHUTDOWN
       ════════════════════════════════════════════════════════════════ */
    App.prototype._wsOnHostShutdown = function () {
        this.onSystemMessage('🔴 Host closed the room.');
        this._wsDisconnect();
        if (typeof this._rtcDisconnect === 'function') this._rtcDisconnect();

        setTimeout(() => {
            this._showScreen('home');
            if (this.videoSection) this.videoSection.classList.add('hidden');
        }, 1500);
    };

    /* ════════════════════════════════════════════════════════════════
       HANDLER — CHAT MESSAGE
       ════════════════════════════════════════════════════════════════ */
    App.prototype._wsOnChat = function (msg) {
        const uid = msg.uid || '';
        const nick = msg.nick || '';
        const text = msg.msg || '';
        const msgId = msg.msg_id || '';
        const dp = msg.dp || '';
        const b64Img = msg.b64_img || '';

        // Skip own messages (we already rendered them locally on send)
        if (uid === this.config.uid) return;

        this.onChatReceived(uid, nick, text, dp, b64Img, msgId);

        // Auto-send delivery ACK
        if (msgId && this._ws && this._ws.readyState === WebSocket.OPEN) {
            this._wsSend({ type: 'msg_delivered', msg_id: msgId });
        }
    };

    /* ════════════════════════════════════════════════════════════════
       HANDLER — DELETE MESSAGE
       ════════════════════════════════════════════════════════════════ */
    App.prototype._wsOnDeleteMsg = function (msg) {
        const msgId = msg.msg_id || '';
        if (msgId) this.onMessageDeleted(msgId);
    };

    /* ════════════════════════════════════════════════════════════════
       HANDLER — FILE RECEIVED
       ════════════════════════════════════════════════════════════════ */
    App.prototype._wsOnFile = function (msg) {
        const uid = msg.uid || '';
        const nick = msg.nick || '';
        const filename = msg.filename || 'file';
        const ext = msg.ext || '';
        const b64data = msg.data || '';
        const msgId = msg.msg_id || '';

        // Skip own files (rendered locally on attach)
        if (uid === this.config.uid) return;

        let chatMsg = `📎 Shared a file: '${filename}'`;
        let b64Img = '';

        if (['png', 'jpg', 'jpeg', 'gif', 'bmp'].includes(ext)) {
            chatMsg = `[IMAGE_PREVIEW]|${filename}`;
            b64Img = 'data:image/jpeg;base64,' + b64data;
        } else if (['mp4', 'mkv', 'avi', 'mov', 'webm'].includes(ext)) {
            chatMsg = `[VIDEO_PREVIEW]|${filename}|`;
            if (b64data) b64Img = 'data:video/mp4;base64,' + b64data;
        }

        this.onChatReceived(uid, nick, chatMsg, '', b64Img, msgId);

        // Auto-download the file
        try {
            const raw = atob(b64data);
            const bytes = new Uint8Array(raw.length);
            for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
            const blob = new Blob([bytes]);
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = filename;
            // Don't auto-trigger download — user clicks the file bubble to save
            // a.click();
        } catch (e) {
            console.warn('[WS] File decode error:', e);
        }
    };

    /* ════════════════════════════════════════════════════════════════
       HANDLER — USER LIST
       ════════════════════════════════════════════════════════════════ */
    App.prototype._wsOnUserList = function (msg) {
        const users = msg.users || [];

        // Update local dp_cache & connected_peers stub (for profile modal)
        users.forEach(u => {
            if (u.dp) {
                if (!this._dpCache) this._dpCache = {};
                this._dpCache[u.uid] = u.dp;
            }
        });

        // Convert to the format updateUserListUI expects
        // (the same format as Eel's js_update_user_list)
        this.updateUserListUI(users);
    };

    /* ════════════════════════════════════════════════════════════════
       HANDLER — PROFILE UPDATE
       ════════════════════════════════════════════════════════════════ */
    App.prototype._wsOnProfileUpdate = function (msg) {
        const uid = msg.uid || '';
        const nick = msg.nick || '';
        const dp = msg.dp || '';

        if (!this._dpCache) this._dpCache = {};
        this._dpCache[uid] = dp;

        // Refresh the user list to pick up new nick/dp
        // (the server will also send an updated user_list right after)
    };

    /* ════════════════════════════════════════════════════════════════
       HANDLER — STATUS UPDATE
       ════════════════════════════════════════════════════════════════ */
    App.prototype._wsOnStatusUpdate = function (msg) {
        const uid = msg.uid || '';
        const status = msg.status || 'online';
        if (uid !== this.config.uid) {
            this.onStatusUpdated(uid, status);
        }
    };

    /* ════════════════════════════════════════════════════════════════
       HANDLER — STREAM START / STOP
       ════════════════════════════════════════════════════════════════ */
    App.prototype._wsOnStreamEvent = function (msg, isLive) {
        // The server will follow up with an updated user_list,
        // so the LIVE badge updates automatically.
    };

    /* ════════════════════════════════════════════════════════════════
       HANDLER — STREAM FRAME (screen-share JPEG via WS)
       ════════════════════════════════════════════════════════════════ */
    App.prototype._wsOnStreamFrame = function (msg) {
        const b64 = msg.frame || '';
        const uid = msg.uid || '';
        if (!b64) return;

        // Only render if we're actively watching this user's stream
        if (this._watchingUid && this._watchingUid === uid) {
            const src = 'data:image/jpeg;base64,' + b64;
            if (this.videoCanvas) {
                this.videoCanvas.src = src;
            }
        }
    };

    /* ════════════════════════════════════════════════════════════════
       HANDLER — SECONDARY HOST PROMPT
       ════════════════════════════════════════════════════════════════ */
    App.prototype._wsOnSecondaryPrompt = function () {
        if (this.secHostPromptModal) {
            this.secHostPromptModal.classList.remove('hidden');
        }
    };

    /* ════════════════════════════════════════════════════════════════
       HANDLER — MIGRATE (host changed)
       ════════════════════════════════════════════════════════════════ */
    App.prototype._wsOnMigrate = function (msg) {
        const newHostUid = msg.new_host_uid || '';
        if (newHostUid === this.config.uid) {
            this.onSystemMessage('👑 You have been promoted to Host!');
            this.currentRoomIsHost = true;
            // The user would need to restart as host — for now just notify
        } else {
            this.onSystemMessage('Host has migrated. Reconnecting…');
            // In a future version the server would send the new host's IP
        }
    };
}
