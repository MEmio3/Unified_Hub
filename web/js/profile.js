/* ═══════════════════════════════════════════════════════════════════
   PROFILE MODULE — Profile modal, avatar changes, user list,
   speaking indicator, upload status, in-room settings
═══════════════════════════════════════════════════════════════════ */

'use strict';

import { escHtml } from './utils.js';

export function profileMixin(App) {

    App.prototype.updateUserListUI = function (users) {
        this.userList.innerHTML = '';
        this.participantCount.textContent = users.length;

        if (!this.originalNicks) this.originalNicks = {};

        users.forEach(u => {
            // Log the permanent HashID on first sight
            if (!this.originalNicks[u.uid]) {
                this.originalNicks[u.uid] = u.nick;
            }

            const item = document.createElement('div');
            item.className = 'user-item';
            item.dataset.uid = u.uid;
            item.dataset.status = u.status || 'online';
            item.style.cursor = 'pointer';

            let avatarHTML = "";
            if (u.dp && u.dp.length > 100) {
                const src = u.dp.startsWith('data:') ? u.dp : 'data:image/jpeg;base64,' + u.dp;
                avatarHTML = `<img src="${src}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" />`;
            } else {
                avatarHTML = u.nick[0].toUpperCase();
            }

            const statusVal = u.status || 'online';
            let badgeHTML = u.isLive ? `<span class="user-badge live-badge" style="background:var(--red); color:white; border:none; cursor:pointer;" title="Click to watch stream!">LIVE</span>` : '';
            if (u.isHost) badgeHTML += `<span class="user-badge">HOST</span>`;

            item.innerHTML = `
            <div class="user-avatar-wrap">
                <div class="user-avatar">${avatarHTML}</div>
                <span class="user-status-dot user-status-${statusVal}" title="Status: ${statusVal}"></span>
            </div>
            <span class="user-nick">${escHtml(u.nick)}</span>
            <div style="margin-left:auto; display:flex; gap:4px;">${badgeHTML}</div>
        `;

            // CLICK logic for Sidebar User List
            item.addEventListener('click', (e) => {
                const rect = item.getBoundingClientRect();
                this._openProfileModal(u.uid, rect.right + 15, Math.max(10, rect.top - 20));
            });

            item.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                this._contextTarget = u.uid;
                this.contextMenu.classList.remove('hidden');
                const vw = window.innerWidth; const vh = window.innerHeight;
                this.contextMenu.style.left = (e.clientX + 160 > vw ? e.clientX - 160 : e.clientX) + 'px';
                this.contextMenu.style.top = (e.clientY + 100 > vh ? e.clientY - 100 : e.clientY) + 'px';
            });

            if (u.isLive) {
                const liveBadge = item.querySelector('.live-badge');
                if (liveBadge) {
                    liveBadge.addEventListener('click', (e) => {
                        e.stopPropagation();
                        eel.py_watch_stream(u.uid)();
                        this.watchingLabel.textContent = `WATCHING: ${u.nick.toUpperCase()}`;
                        this.videoSection.classList.remove('hidden');
                    });
                }
            }
            this.userList.appendChild(item);
        });
    };

    App.prototype.setUserSpeaking = function (uid, speaking) {
        const item = this.userList.querySelector(`[data-uid="${uid}"]`);
        if (item) {
            item.classList.add('speaking');
            clearTimeout(item._speakTimer);
            item._speakTimer = setTimeout(() => item.classList.remove('speaking'), 500);
        }
    };

    App.prototype.setUploadStatus = function (isUploading, filename) {
        if (isUploading) {
            this.uploadStatus.style.display = 'inline';
            this.uploadStatus.style.color = 'var(--amber)';
            this.uploadStatus.textContent = `⏳ Uploading...`;
        } else {
            this.uploadStatus.style.color = 'var(--green)';
            this.uploadStatus.textContent = `✅ Sent!`;
            setTimeout(() => { this.uploadStatus.style.display = 'none'; }, 2000);
        }
    };

    App.prototype._resetProfileInactivityTimer = function () {
        clearTimeout(this.profileInactivityTimer);
        this.profileInactivityTimer = setTimeout(() => {
            this._closeProfileModal();
        }, 10000); // 10 seconds of inactivity triggers auto-close
    };

    App.prototype._openProfileModal = function (uid, x = null, y = null) {
        if (!uid) return;

        let peer = null;
        if (uid === this.config.uid) {
            peer = { uid: this.config.uid, nick: this.config.nickname, bio: this.config.bio, dp: this.config.dp_dataurl };
        } else {
            const item = this.userList.querySelector(`[data-uid="${uid}"]`);
            if (item) {
                const nickEl = item.querySelector('.user-nick');
                const nick = nickEl ? nickEl.textContent.replace(' ✦', '') : '';
                const imgEl = item.querySelector('.user-avatar img');
                peer = { uid: uid, nick: nick, bio: "User is in the voice channel.", dp: imgEl ? imgEl.src : '' };
            } else if (this.originalNicks && this.originalNicks[uid]) {
                peer = { uid: uid, nick: this.originalNicks[uid], bio: "User is in the voice channel.", dp: '' };
            }
        }

        if (!peer) return;

        this.modalNick.textContent = peer.nick || 'Unknown';

        // HashID Setup: Always displays their permanent original nickname next to the profile!
        const originalNick = (this.originalNicks && this.originalNicks[peer.uid]) ? this.originalNicks[peer.uid] : peer.nick;
        const hashId = `#${originalNick}`;
        this.modalUID.textContent = `HashID: ${hashId}`;
        this.modalBio.textContent = peer.bio || '—';

        // ── Status display with real status ──
        let statusVal = 'online';
        if (uid === this.config.uid) {
            statusVal = this._myStatus || 'online';
        } else {
            const item = this.userList && this.userList.querySelector(`[data-uid="${uid}"]`);
            if (item) statusVal = item.dataset.status || 'online';
        }
        const statusLabels = { online: 'ONLINE', idle: 'IDLE', dnd: 'DO NOT DISTURB', invisible: 'INVISIBLE (OFFLINE)' };
        const statusColors = { online: 'var(--green)', idle: 'var(--amber)', dnd: 'var(--red)', invisible: '#555' };
        const statusLabel = statusLabels[statusVal] || 'ONLINE';
        const statusColor = statusColors[statusVal] || 'var(--green)';

        const modalStatusEl = this.profileModal.querySelector('#modalStatus');
        const modalStatusDot = this.profileModal.querySelector('.modal-status .status-dot');
        const modalStatusRow = this.profileModal.querySelector('.modal-status');
        if (modalStatusEl) modalStatusEl.textContent = statusLabel;
        if (modalStatusDot) {
            modalStatusDot.style.background = statusColor;
            modalStatusDot.style.boxShadow = statusVal === 'online' ? `0 0 8px ${statusColor}` : 'none';
            modalStatusDot.style.animation = statusVal === 'online' ? '' : 'none';
        }
        // Own profile: clicking status opens the status selector
        if (modalStatusRow) {
            if (uid === this.config.uid) {
                modalStatusRow.style.cursor = 'pointer';
                modalStatusRow.title = 'Click to change your status';
                modalStatusRow.onclick = (e) => {
                    e.stopPropagation();
                    this._showStatusMenu(e.clientX, e.clientY);
                };
            } else {
                modalStatusRow.style.cursor = 'default';
                modalStatusRow.title = '';
                modalStatusRow.onclick = null;
            }
        }

        // ── Volume Slider (shown for other users only) ──
        let volSliderWrap = this.profileModal.querySelector('.modal-vol-wrap');
        if (!volSliderWrap) {
            volSliderWrap = document.createElement('div');
            volSliderWrap.className = 'modal-vol-wrap';
            volSliderWrap.style.cssText = 'margin-top:14px; display:flex; align-items:center; gap:10px;';
            volSliderWrap.innerHTML = `
            <span style="font-size:0.6rem; color:var(--text-muted); letter-spacing:0.08em; white-space:nowrap; font-family:var(--font-display);">🔊 VOLUME</span>
            <input type="range" class="modal-vol-slider" min="0" max="200" step="5" value="100"
                style="flex:1; accent-color:var(--green); cursor:pointer;" />
            <span class="modal-vol-label" style="font-size:0.65rem; color:var(--green); font-family:var(--font-display); min-width:34px; text-align:right;">100%</span>`;
            const box = this.profileModal.querySelector('.modal-box');
            box.appendChild(volSliderWrap);
        }
        const volSlider = volSliderWrap.querySelector('.modal-vol-slider');
        const volLabel = volSliderWrap.querySelector('.modal-vol-label');
        if (peer.uid === this.config.uid) {
            volSliderWrap.style.display = 'none';
        } else {
            volSliderWrap.style.display = 'flex';
            const currentVol = Math.round((this._userVolumes && this._userVolumes[peer.uid] !== undefined ? this._userVolumes[peer.uid] : 1.0) * 100);
            volSlider.value = currentVol;
            volLabel.textContent = currentVol + '%';
            volSlider.oninput = () => {
                const pct = parseInt(volSlider.value);
                volLabel.textContent = pct + '%';
                if (!this._userVolumes) this._userVolumes = {};
                this._userVolumes[peer.uid] = pct / 100;
                // Route through WebRTC (browser-native)
                if (typeof this._rtcSetUserVolume === 'function') {
                    this._rtcSetUserVolume(peer.uid, pct / 100);
                }
            };
        }

        if (peer.dp && peer.dp.length > 100) {
            const src = peer.dp.startsWith('data:') ? peer.dp : 'data:image/jpeg;base64,' + peer.dp;
            this.modalAvatar.innerHTML = `<img src="${src}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" />`;
        } else {
            this.modalAvatar.textContent = (peer.nick || '?')[0].toUpperCase();
        }

        // Mid-Call Avatar Change Logic (Only on your own card)
        this.modalAvatar.style.cursor = peer.uid === this.config.uid ? 'pointer' : 'default';
        this.modalAvatar.onclick = () => {
            this._resetProfileInactivityTimer();
            if (peer.uid === this.config.uid) {
                eel.py_change_avatar()((b64) => {
                    if (b64) {
                        this.config.dp_dataurl = b64;
                        this.modalAvatar.innerHTML = `<img src="${b64}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" />`;
                        eel.py_save_config(this.config)();
                        this._populateTopbar();
                        this.showToast('room', 'AVATAR INSTANTLY UPDATED');
                    }
                });
            }
        };

        const box = this.profileModal.querySelector('.modal-box');

        // Completely remove ALL CSS transitions for instant snap!
        box.style.transition = 'none';
        this.profileModal.style.transition = 'none';

        // Instant Click Mode with strict Bounds Checking
        if (x !== null && y !== null) {
            const boxWidth = 340;
            const boxHeight = 280;
            let finalX = x;
            let finalY = y;

            // Secure screen edge collision! Reverses box position to left if it hits the right boundary.
            if (finalX + boxWidth > window.innerWidth) {
                finalX = x - boxWidth - 60;
            }
            if (finalY + boxHeight > window.innerHeight) {
                finalY = window.innerHeight - boxHeight - 20;
            }
            if (finalX < 10) finalX = 10;
            if (finalY < 10) finalY = 10;

            this.profileModal.style.background = 'transparent';
            this.profileModal.style.backdropFilter = 'none';
            box.style.position = 'absolute';
            box.style.left = finalX + 'px';
            box.style.top = finalY + 'px';
            if (this.profileModalClose) this.profileModalClose.classList.add('hidden');

            // Reset inactivity timer when moving mouse inside the modal or clicking
            this.profileModal.onmousemove = () => { this._resetProfileInactivityTimer(); };
            this.profileModal.onclick = () => { this._resetProfileInactivityTimer(); };

        } else {
            // Classic Center Modal fallback
            this.profileModal.style.background = 'rgba(0,0,0,0.65)';
            this.profileModal.style.backdropFilter = 'blur(6px)';
            box.style.position = 'relative';
            box.style.left = 'auto';
            box.style.top = 'auto';
            if (this.profileModalClose) this.profileModalClose.classList.remove('hidden');
            this.profileModal.onmousemove = null;
            this.profileModal.onclick = null;
        }

        this.profileModal.classList.remove('hidden');
        this.profileModal.style.opacity = '1';
        box.style.opacity = '1';
        box.style.transform = 'scale(1)';

        // Start 10-second idle auto-close
        this._resetProfileInactivityTimer();
    };

    App.prototype._closeProfileModal = function () {
        clearTimeout(this.profileInactivityTimer);
        if (!this.profileModal) return;
        const box = this.profileModal.querySelector('.modal-box');
        if (box.style.position === 'absolute') {
            // Absolute Instant Vanish. No fade out.
            this.profileModal.style.transition = 'none';
            box.style.transition = 'none';
            this.profileModal.style.opacity = '0';
            box.style.opacity = '0';
            this.profileModal.classList.add('hidden');
        } else {
            this.profileModal.classList.add('hidden');
        }
    };

    App.prototype._bindProfileEvents = function () {
        // In-Room Settings
        if (this.roomSettingsBtn) {
            this.roomSettingsBtn.addEventListener('click', () => {
                this.settingsNick.value = this.config.nickname || '';
                this.settingsBio.value = this.config.bio || '';
                if (this.config.dp_dataurl) {
                    this.settingsAvatarPreview.src = this.config.dp_dataurl;
                    this.settingsAvatarPreview.classList.remove('hidden');
                    this.settingsAvatarPlaceholder.classList.add('hidden');
                } else {
                    this.settingsAvatarPreview.classList.add('hidden');
                    this.settingsAvatarPlaceholder.classList.remove('hidden');
                }
                // Populate audio device dropdowns (browser-native)
                if (this.settingsAudioInput && this.settingsAudioOutput) {
                    (async () => {
                        try {
                            // Ensure permission to read device labels
                            try { await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { }
                            const devices = await navigator.mediaDevices.enumerateDevices();
                            const inputs = devices.filter(d => d.kind === 'audioinput');
                            const outputs = devices.filter(d => d.kind === 'audiooutput');

                            const populate = (select, list, savedId) => {
                                const cur = select.value;
                                select.innerHTML = '';
                                list.forEach((d, i) => {
                                    const o = document.createElement('option');
                                    o.value = d.deviceId;
                                    o.textContent = d.label || `Device ${i + 1}`;
                                    select.appendChild(o);
                                });
                                if (savedId) select.value = savedId;
                                else select.value = cur || '';
                            };
                            populate(this.settingsAudioInput, inputs, this._savedInputDeviceId);
                            populate(this.settingsAudioOutput, outputs, this._savedOutputDeviceId);
                        } catch (e) {
                            console.warn('[Profile] Device enumeration failed:', e);
                        }
                    })();
                }
                this.inRoomSettingsModal.classList.remove('hidden');
            });
        }

        if (this.settingsCloseBtn) {
            this.settingsCloseBtn.addEventListener('click', () => this.inRoomSettingsModal.classList.add('hidden'));
        }

        if (this.inRoomSettingsModal) {
            this.inRoomSettingsModal.addEventListener('mousedown', (e) => {
                if (e.target === this.inRoomSettingsModal) this.inRoomSettingsModal.classList.add('hidden');
            });
        }

        if (this.settingsAvatarZone) {
            this.settingsAvatarZone.addEventListener('click', () => {
                eel.py_change_avatar()((b64) => {
                    if (b64) {
                        this.config.dp_dataurl = b64;
                        this.settingsAvatarPreview.src = b64;
                        this.settingsAvatarPreview.classList.remove('hidden');
                        this.settingsAvatarPlaceholder.classList.add('hidden');
                    }
                });
            });
        }

        if (this.settingsSaveBtn) {
            this.settingsSaveBtn.addEventListener('click', () => {
                const nick = this.settingsNick.value.trim();
                if (nick) this.config.nickname = nick;
                this.config.bio = this.settingsBio.value.trim();
                eel.py_save_config(this.config)();
                this._populateTopbar();

                // Apply audio device changes (browser-native WebRTC)
                if (this.settingsAudioInput) {
                    const deviceId = this.settingsAudioInput.value;
                    this._savedInputDeviceId = deviceId;
                    if (typeof this._rtcSwitchMic === 'function') {
                        this._rtcSwitchMic(deviceId);
                    }
                }
                if (this.settingsAudioOutput) {
                    const deviceId = this.settingsAudioOutput.value;
                    this._savedOutputDeviceId = deviceId;
                    if (typeof this._rtcSwitchSpeaker === 'function') {
                        this._rtcSwitchSpeaker(deviceId);
                    }
                }

                // Broadcast nick/dp change over WS if connected
                if (this._ws && this._ws.readyState === WebSocket.OPEN) {
                    this._wsSend({
                        type: 'profile_update',
                        uid: this.config.uid,
                        nick: this.config.nickname,
                        dp: this.config.dp_dataurl || '',
                    });
                }

                this.showToast('room', 'SETTINGS APPLIED');
                this.inRoomSettingsModal.classList.add('hidden');
            });
        }
    };
}
