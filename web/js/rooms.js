/* ═══════════════════════════════════════════════════════════════════
   ROOMS MODULE — Host, join, saved channels, room enter/leave,
   disconnect flow, background lobby, migration

   UPDATED: All flows now integrate with the WebSocket client
   (wsClient.js) and WebRTC voice engine (rtcClient.js).
   py_start_host / py_start_client return { ws_url } which the
   browser uses to open its own WebSocket + RTCPeerConnection.
═══════════════════════════════════════════════════════════════════ */

'use strict';

import { escHtml, generateChannelUID } from './utils.js';

export function roomsMixin(App) {

    App.prototype._renderSavedChannels = function () {
        const channels = this.config.saved_channels || [];
        const hosted = channels.filter(c => c.mode === 'host');
        const joined = channels.filter(c => c.mode === 'join');

        const renderList = (list, container) => {
            if (!list.length) {
                container.innerHTML = '<p class="empty-hint">No channels found</p>';
                return;
            }
            container.innerHTML = list.map((ch) => `
          <div class="recent-item ch-card" data-ch-code="${ch.code}" data-ch-ip="${ch.ip}" data-ch-port="${ch.port}">
            <div class="ch-card-top">
              <span class="channel-ping-dot pinging" title="Checking if host is online..."></span>
              <div class="recent-item-info">
                <div class="recent-item-name">${escHtml(ch.name || 'Unknown Room')}</div>
                <div class="recent-item-meta">${ch.ip}:${ch.port} &nbsp;·&nbsp; ${ch.code}</div>
              </div>
            </div>
            <div class="ch-card-actions">
              ${ch.mode === 'host' ? `
                <button class="ch-icon-btn ch-launch-btn" title="Launch server in background" data-launch-bg="${ch.code}">
                  <svg viewBox="0 0 24 24" fill="none"><polygon points="5,3 19,12 5,21" fill="currentColor"/></svg>
                  <span class="ch-btn-label">LAUNCH</span>
                </button>
                <div class="ch-divider"></div>
                <button class="ch-icon-btn ch-voice-btn" title="Enter with Voice &amp; Chat" data-launch="${ch.code}">
                  <svg viewBox="0 0 24 24" fill="none"><rect x="9" y="2" width="6" height="12" rx="3" stroke="currentColor" stroke-width="1.8"/><path d="M5 11a7 7 0 0 0 14 0" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><line x1="12" y1="18" x2="12" y2="22" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><line x1="9" y1="22" x2="15" y2="22" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
                </button>
                <button class="ch-icon-btn ch-text-btn" title="Enter as Text Only (no mic)" data-launch-host-text="${ch.code}">
                  <svg viewBox="0 0 24 24" fill="none"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><line x1="8" y1="10" x2="16" y2="10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><line x1="8" y1="14" x2="13" y2="14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
                </button>
              ` : `
                <button class="ch-icon-btn ch-voice-btn" title="Join with Voice &amp; Chat" data-launch-voice="${ch.code}">
                  <svg viewBox="0 0 24 24" fill="none"><rect x="9" y="2" width="6" height="12" rx="3" stroke="currentColor" stroke-width="1.8"/><path d="M5 11a7 7 0 0 0 14 0" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><line x1="12" y1="18" x2="12" y2="22" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><line x1="9" y1="22" x2="15" y2="22" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
                </button>
                <button class="ch-icon-btn ch-text-btn" title="Join Text Only (no mic)" data-launch-text="${ch.code}">
                  <svg viewBox="0 0 24 24" fill="none"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><line x1="8" y1="10" x2="16" y2="10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><line x1="8" y1="14" x2="13" y2="14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
                </button>
              `}
              <button class="ch-icon-btn ch-remove-btn" title="Remove channel" data-remove="${ch.code}">
                <svg viewBox="0 0 24 24" fill="none"><line x1="18" y1="6" x2="6" y2="18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="6" y1="6" x2="18" y2="18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
              </button>
            </div>
          </div>
        `).join('');

            // ── Background-only LAUNCH (host only) ───────────────────────────────
            container.querySelectorAll('[data-launch-bg]').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const code = btn.dataset.launchBg;
                    const ch = channels.find(c => c.code === code);
                    if (!ch) return;
                    if (btn.classList.contains('running')) {
                        this.showToast('home', '✅ SERVER ALREADY RUNNING');
                        return;
                    }
                    btn.disabled = true;
                    btn.classList.add('launching');
                    const prevCode = ch.code;
                    const channelUid = ch.channelUid || ch.code;
                    eel.py_start_host(ch.name, ch.port, ch.password || '', prevCode, channelUid, true)((result) => {
                        const roomCode = (result && typeof result === 'object') ? result.code : result;
                        this._saveCurrentChannel(ch.name, ch.port, ch.password || '', roomCode, 'host', channelUid);
                        btn.disabled = false;
                        btn.classList.remove('launching');
                        btn.classList.add('running');
                        btn.title = 'Server is RUNNING — use Voice or Chat to enter';
                        btn.innerHTML = `<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="4" fill="currentColor"/><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/></svg><span class="ch-btn-label">RUNNING</span>`;
                        this.serverBanner.classList.remove('hidden');
                        this.showToast('home', '✅ SERVER RUNNING — use Voice or Chat to enter');
                    });
                });
            });

            // ── Voice+Text join / host launch-and-enter ───────────────────────────
            container.querySelectorAll('[data-launch], [data-launch-voice]').forEach(btn => {
                btn.addEventListener('click', () => {
                    const code = btn.dataset.launch || btn.dataset.launchVoice;
                    const ch = channels.find(c => c.code === code);
                    if (!ch) return;
                    if (ch.mode === 'host') {
                        this._clearChat();
                        this.userList.innerHTML = '';
                        this.originalNicks = {};
                        this.currentRoomIsHost = true;
                        this._textOnlyMode = false;
                        const prevCode = ch.code;
                        const channelUid = ch.channelUid || ch.code;
                        const msgEl = this.onSystemMessage(`Hosting on port ${ch.port}<span id="hostAnimDots">.</span>`, true);
                        let dots = 1;
                        const anim = setInterval(() => {
                            const el = document.getElementById('hostAnimDots');
                            if (!el) { clearInterval(anim); return; }
                            dots = (dots % 3) + 1; el.textContent = '.'.repeat(dots);
                        }, 400);
                        eel.py_start_host(ch.name, ch.port, ch.password || '', prevCode, channelUid, false)((result) => {
                            clearInterval(anim);
                            const roomCode = (result && typeof result === 'object') ? result.code : result;
                            const history = (result && typeof result === 'object' && Array.isArray(result.history)) ? result.history : [];
                            const wsUrl = (result && typeof result === 'object') ? result.ws_url : null;
                            if (msgEl) { msgEl.innerHTML = `✅ HOSTED USING PORT ${ch.port}`; msgEl.style.color = 'var(--green)'; msgEl.style.fontWeight = 'bold'; }
                            this._enterRoom(ch.name, roomCode, true, false);
                            this._setChatReady();
                            history.forEach(m => {
                                this.onChatReceived(m.uid, m.nick, m.msg, m.dp, m.b64_img, m.msg_id || '');
                                if (m.msg_id && m.reactions && Object.keys(m.reactions).length > 0) this._onMsgReact(m.msg_id, m.reactions);
                            });
                            this._saveCurrentChannel(ch.name, ch.port, ch.password || '', roomCode, 'host', channelUid);
                            // ── Connect browser WebSocket + WebRTC to own server ──
                            if (wsUrl) {
                                this._wsConnect(wsUrl, {
                                    uid: this.config.uid, nick: this.config.nickname,
                                    password: ch.password || '', dp: this.config.dp_dataurl || '',
                                    bio: this.config.bio || '', isHost: true,
                                });
                            }
                        });
                    } else {
                        // Client voice+text join via saved channel
                        this.joinIP.value = ch.ip;
                        this.joinPort.value = ch.port;
                        this.joinPassword.value = ch.password || '';
                        this._textOnlyMode = false;
                        this.joinBtn.click();
                    }
                });
            });

            // ── Host Text-Only enter ──────────────────────────────────────────────
            container.querySelectorAll('[data-launch-host-text]').forEach(btn => {
                btn.addEventListener('click', () => {
                    const code = btn.dataset.launchHostText;
                    const ch = channels.find(c => c.code === code);
                    if (!ch) return;
                    this._clearChat();
                    this.userList.innerHTML = '';
                    this.originalNicks = {};
                    this.currentRoomIsHost = true;
                    this._textOnlyMode = true;
                    const prevCode = ch.code;
                    const channelUid = ch.channelUid || ch.code;
                    const msgEl = this.onSystemMessage(`Starting server on port ${ch.port} (text only)…`, true);
                    eel.py_start_host(ch.name, ch.port, ch.password || '', prevCode, channelUid, true)((result) => {
                        const roomCode = (result && typeof result === 'object') ? result.code : result;
                        const history = (result && typeof result === 'object' && Array.isArray(result.history)) ? result.history : [];
                        const wsUrl = (result && typeof result === 'object') ? result.ws_url : null;
                        if (msgEl) { msgEl.innerHTML = `✅ SERVER ACTIVE — TEXT ONLY`; msgEl.style.color = 'var(--green)'; }
                        this._enterRoom(ch.name, roomCode, true, true);
                        this._setChatReady();
                        history.forEach(m => {
                            this.onChatReceived(m.uid, m.nick, m.msg, m.dp, m.b64_img, m.msg_id || '');
                            if (m.msg_id && m.reactions && Object.keys(m.reactions).length > 0) this._onMsgReact(m.msg_id, m.reactions);
                        });
                        this._saveCurrentChannel(ch.name, ch.port, ch.password || '', roomCode, 'host', channelUid);
                        // ── Connect browser WebSocket (no WebRTC in text-only) ──
                        if (wsUrl) {
                            this._wsConnect(wsUrl, {
                                uid: this.config.uid, nick: this.config.nickname,
                                password: ch.password || '', dp: this.config.dp_dataurl || '',
                                bio: this.config.bio || '', isHost: true,
                            });
                        }
                    });
                });
            });

            // ── Client Text-Only join ─────────────────────────────────────────────
            container.querySelectorAll('[data-launch-text]').forEach(btn => {
                btn.addEventListener('click', () => {
                    const ch = channels.find(c => c.code === btn.dataset.launchText);
                    if (!ch) return;
                    this._clearChat();
                    this.userList.innerHTML = '';
                    this.originalNicks = {};
                    this._textOnlyMode = true;
                    this.loadingOverlay.classList.remove('hidden');
                    this.joinTimeout = setTimeout(() => {
                        this.loadingOverlay.classList.add('hidden');
                        this.showToast('home', 'CONNECTION TIMED OUT', true);
                    }, 5000);
                    // Client text-only → get ws_url, browser opens WS (no WebRTC)
                    eel.py_start_client_text_only(ch.ip, ch.port, ch.password || '')((result) => {
                        const wsUrl = (result && typeof result === 'object') ? result.ws_url : null;
                        if (wsUrl) {
                            this.currentRoomIsHost = false;
                            this._wsConnect(wsUrl, {
                                uid: this.config.uid, nick: this.config.nickname,
                                password: ch.password || '', dp: this.config.dp_dataurl || '',
                                bio: this.config.bio || '',
                            });
                        } else {
                            this.loadingOverlay.classList.add('hidden');
                            this.showToast('home', 'CONNECTION FAILED', true);
                        }
                    });
                });
            });

            // ── Remove channel ────────────────────────────────────────────────────
            container.querySelectorAll('[data-remove]').forEach(btn => {
                btn.addEventListener('click', () => {
                    const code = btn.dataset.remove;
                    this.config.saved_channels = this.config.saved_channels.filter(c => c.code !== code);
                    eel.py_save_config(this.config)();
                    this._renderSavedChannels();
                });
            });
        };

        renderList(hosted, this.hostedList);
        renderList(joined, this.savedList);

        // Async-ping each saved channel to show if it's online
        const allItems = [...(this.hostedList ? this.hostedList.querySelectorAll('.recent-item[data-ch-ip]') : []),
        ...(this.savedList ? this.savedList.querySelectorAll('.recent-item[data-ch-ip]') : [])];
        allItems.forEach(item => {
            const ip = item.dataset.chIp;
            const port = item.dataset.chPort;
            if (!ip || !port) return;
            const dot = item.querySelector('.channel-ping-dot');
            eel.py_ping_host(ip, port)((online) => {
                if (!dot || !item.isConnected) return;
                if (online) {
                    dot.className = 'channel-ping-dot online';
                    dot.title = 'Host is ONLINE — ready to join';
                    item.classList.add('channel-active');
                } else {
                    dot.className = 'channel-ping-dot offline';
                    dot.title = 'Host is offline';
                    item.classList.remove('channel-active');
                }
            });
        });
    };

    App.prototype._saveCurrentChannel = function (name, port, password, code, mode, existingUid = null) {
        let channelUid = existingUid;
        if (mode === 'host' && !channelUid) {
            channelUid = generateChannelUID();
        }

        const entry = {
            name: name,
            ip: mode === 'host' ? (this.hostIP && this.hostIP.value ? this.hostIP.value : '0.0.0.0') : (this.joinIP.value || '127.0.0.1'),
            port: port,
            code: code,
            channelUid: channelUid,
            mode: mode,
            password: password,
            savedAt: Date.now()
        };
        if (!this.config.saved_channels) this.config.saved_channels = [];

        const existingIdx = this.config.saved_channels.findIndex(c => (mode === 'host' && c.channelUid === channelUid) || (mode === 'join' && c.code === code));

        if (existingIdx >= 0) {
            this.config.saved_channels[existingIdx] = entry;
        } else {
            this.config.saved_channels.push(entry);
        }
        eel.py_save_config(this.config)();
        this._renderSavedChannels();
    };

    App.prototype._enterRoom = function (name, code, isHost, textOnly = false) {
        this.roomNameDisplay.textContent = name;
        this.roomCodeDisplay.textContent = code;
        this._textOnlyMode = textOnly;

        this.connectionStatus.classList.add('connected');
        if (textOnly) {
            this.connectionLabel.textContent = '💬 TEXT ONLY';
        } else {
            this.connectionLabel.textContent = isHost ? 'HOST — ACTIVE' : 'CONNECTED';
        }

        document.querySelectorAll('.host-only').forEach(el => {
            if (isHost) el.classList.remove('hidden');
            else el.classList.add('hidden');
        });

        // Hide voice controls when in text-only mode
        const voiceControls = [
            document.getElementById('micBtn'),
            document.getElementById('deafenBtn'),
            document.getElementById('liveBtn'),
            document.getElementById('micBtnCaret'),
            document.getElementById('deafenBtnCaret'),
        ];
        voiceControls.forEach(el => {
            if (!el) return;
            if (textOnly) { el.style.display = 'none'; }
            else { el.style.display = ''; }
        });

        this._showScreen('room');
    };

    /* ══════════════════════════════════════════════════════════════
       _cleanupRoom — shared teardown for all disconnect paths
       Disconnects WebSocket + WebRTC and resets UI state.
       ══════════════════════════════════════════════════════════════ */
    App.prototype._cleanupRoom = function () {
        if (typeof this._wsDisconnect === 'function') this._wsDisconnect();
        if (typeof this._rtcDisconnect === 'function') this._rtcDisconnect();
        if (this.videoSection) this.videoSection.classList.add('hidden');
        this._textOnlyMode = false;
    };

    App.prototype._bindRoomEvents = function () {
        // ── HOST BUTTON ──
        this.hostBtn.addEventListener('click', () => {
            const name = this.hostRoomName.value.trim() || 'Unnamed Room';
            const port = this.hostPort.value || "25565";
            const pwd = this.hostPassword.value.trim();
            this.currentRoomIsHost = true;
            this._textOnlyMode = false;

            let prevCode = this.hostBtn.dataset.rehostCode || null;
            let channelUid = this.hostBtn.dataset.channelUid || null;

            if (!channelUid) {
                const existing = (this.config.saved_channels || []).find(c => c.mode === 'host' && c.name === name && String(c.port) === String(port));
                if (existing) {
                    prevCode = existing.code;
                    channelUid = existing.channelUid || existing.code;
                } else {
                    channelUid = generateChannelUID();
                }
            }

            this._clearChat();
            this.userList.innerHTML = '';
            this.originalNicks = {};

            const msgEl = this.onSystemMessage(`Hosting on port ${port}<span id="hostAnimDots">.</span>`, true);
            let dots = 1;
            const anim = setInterval(() => {
                const el = document.getElementById('hostAnimDots');
                if (!el) { clearInterval(anim); return; }
                dots = (dots % 3) + 1;
                el.textContent = '.'.repeat(dots);
            }, 400);

            eel.py_start_host(name, port, pwd, prevCode, channelUid)((result) => {
                clearInterval(anim);
                const roomCode = (result && typeof result === 'object') ? result.code : result;
                const history = (result && typeof result === 'object' && Array.isArray(result.history)) ? result.history : [];
                const wsUrl = (result && typeof result === 'object') ? result.ws_url : null;

                if (msgEl) {
                    msgEl.innerHTML = `✅ HOSTED USING PORT ${port}`;
                    msgEl.style.color = "var(--green)";
                    msgEl.style.fontWeight = "bold";
                }
                this._enterRoom(name, roomCode, true);

                history.forEach(m => this.onChatReceived(m.uid, m.nick, m.msg, m.dp, m.b64_img, m.msg_id || ''));
                this._setChatReady();

                this.hostBtn.dataset.rehostCode = '';
                this.hostBtn.dataset.channelUid = '';
                this._saveCurrentChannel(name, port, pwd, roomCode, 'host', channelUid);

                // ── Connect browser WebSocket + WebRTC to own server ──
                if (wsUrl) {
                    this._wsConnect(wsUrl, {
                        uid: this.config.uid, nick: this.config.nickname,
                        password: pwd, dp: this.config.dp_dataurl || '',
                        bio: this.config.bio || '', isHost: true,
                    });
                }
            });
        });

        // ── JOIN BUTTON ──
        this.joinBtn.addEventListener('click', () => {
            const ip = this.joinIP.value.trim();
            const port = this.joinPort.value || "25565";
            const pwd = this.joinPassword.value.trim();
            if (!ip) return;
            this.currentRoomIsHost = false;

            this._clearChat();
            this.userList.innerHTML = '';

            this.loadingOverlay.classList.remove('hidden');

            this.joinTimeout = setTimeout(() => {
                this.loadingOverlay.classList.add('hidden');
                this.showToast('home', 'CONNECTION TIMED OUT', true);
            }, 5000);

            // Client mode: Python returns { ws_url }, browser opens WS directly
            eel.py_start_client(ip, port, pwd)((result) => {
                const wsUrl = (result && typeof result === 'object') ? result.ws_url : null;
                if (wsUrl) {
                    this._wsConnect(wsUrl, {
                        uid: this.config.uid, nick: this.config.nickname,
                        password: pwd, dp: this.config.dp_dataurl || '',
                        bio: this.config.bio || '',
                    });
                    // Room entry happens in _wsOnAccepted when server responds
                } else {
                    this.loadingOverlay.classList.add('hidden');
                    this.showToast('home', 'CONNECTION FAILED', true);
                }
            });
        });

        // ── HOST DISCONNECT FLOW ──
        this.leaveRoomBtn.addEventListener('click', () => {
            if (this.currentRoomIsHost) {
                this.hostDisconnectModal.classList.remove('hidden');
            } else {
                this._cleanupRoom();
                eel.py_disconnect(true)();
                this._showScreen('home');
                this._renderSavedChannels();
            }
        });

        this.hostDisconnectClose.addEventListener('click', () => this.hostDisconnectModal.classList.add('hidden'));

        this.btnRealShutdown.addEventListener('click', () => {
            this._cleanupRoom();
            eel.py_disconnect(true)();
            this._showScreen('home');
            this.serverBanner.classList.add('hidden');
            this.hostDisconnectModal.classList.add('hidden');
            this._renderSavedChannels();
        });

        this.btnBgLobby.addEventListener('click', () => {
            // Disconnect WS/RTC but keep the Python server running
            if (typeof this._wsDisconnect === 'function') this._wsDisconnect();
            if (typeof this._rtcDisconnect === 'function') this._rtcDisconnect();
            eel.py_disconnect(false)();
            this._showScreen('home');
            this.serverBanner.classList.remove('hidden');
            this.hostDisconnectModal.classList.add('hidden');
            if (this.videoSection) this.videoSection.classList.add('hidden');
            this._renderSavedChannels();
        });

        this.btnMigrateHost.addEventListener('click', () => {
            eel.py_migrate_server()((success) => {
                if (success) {
                    this._cleanupRoom();
                    this._showScreen('home');
                    this.hostDisconnectModal.classList.add('hidden');
                    this._renderSavedChannels();
                } else {
                    this.onSystemMessage("⚠️ Cannot migrate because no Secondary Host is assigned.");
                    this.hostDisconnectModal.classList.add('hidden');
                }
            });
        });

        // ── SECONDARY HOST PROMPT ──
        this.btnAcceptSecHost.addEventListener('click', () => {
            this.secHostPromptModal.classList.add('hidden');
            this.onSystemMessage("Testing port capability...");
            setTimeout(() => {
                eel.py_accept_secondary()();
            }, 1500);
        });

        this.btnDeclineSecHost.addEventListener('click', () => {
            this.secHostPromptModal.classList.add('hidden');
        });

        // ── RE-ENTER (voice + text) ──
        this.reenterBtn.addEventListener('click', () => {
            this._clearChat();
            this.userList.innerHTML = '';
            this._textOnlyMode = false;

            eel.py_reenter_vc()((roomInfo) => {
                if (roomInfo) {
                    this._enterRoom(roomInfo.name, roomInfo.code, true, false);
                    this.serverBanner.classList.add('hidden');
                    this._setChatReady();

                    // Replay history
                    if (roomInfo.history && roomInfo.history.length) {
                        roomInfo.history.forEach(m => {
                            this.onChatReceived(m.uid, m.nick, m.msg, m.dp || '', m.b64_img || '', m.msg_id || '');
                            if (m.msg_id && m.reactions && Object.keys(m.reactions).length > 0) this._onMsgReact(m.msg_id, m.reactions);
                        });
                    }

                    // Reconnect browser WS + WebRTC to own server
                    if (roomInfo.ws_url) {
                        this._wsConnect(roomInfo.ws_url, {
                            uid: this.config.uid, nick: this.config.nickname,
                            password: '', dp: this.config.dp_dataurl || '',
                            bio: this.config.bio || '', isHost: true,
                        });
                    }
                }
            });
        });

        // ── RE-ENTER (text only) ──
        this.reenterTextBtn.addEventListener('click', () => {
            this._clearChat();
            this.userList.innerHTML = '';
            this._textOnlyMode = true;

            eel.py_reenter_text_only()((roomInfo) => {
                if (roomInfo) {
                    this.roomNameDisplay.textContent = roomInfo.name;
                    this.roomCodeDisplay.textContent = roomInfo.code;
                    this.connectionStatus.classList.add('connected');
                    this.connectionLabel.textContent = '💬 TEXT ONLY';
                    document.querySelectorAll('.host-only').forEach(el => el.classList.remove('hidden'));

                    this._enterRoom(roomInfo.name, roomInfo.code, true, true);
                    this.serverBanner.classList.add('hidden');
                    this._setChatReady();

                    if (roomInfo.history && roomInfo.history.length) {
                        roomInfo.history.forEach(m => {
                            this.onChatReceived(m.uid, m.nick, m.msg, m.dp || '', m.b64_img || '', m.msg_id || '');
                            if (m.msg_id && m.reactions && Object.keys(m.reactions).length > 0) this._onMsgReact(m.msg_id, m.reactions);
                        });
                    }

                    // Reconnect browser WS only (no WebRTC in text-only)
                    if (roomInfo.ws_url) {
                        this._wsConnect(roomInfo.ws_url, {
                            uid: this.config.uid, nick: this.config.nickname,
                            password: '', dp: this.config.dp_dataurl || '',
                            bio: this.config.bio || '', isHost: true,
                        });
                    }
                }
            });
        });

        this.shutdownBtn.addEventListener('click', () => {
            this._cleanupRoom();
            eel.py_disconnect(true)();
            this.serverBanner.classList.add('hidden');
            this.showToast('home', 'SERVER SHUTDOWN SUCCESS');
            this._renderSavedChannels();
        });
    };
}
