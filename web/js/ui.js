/* ═══════════════════════════════════════════════════════════════════
   UI MODULE — Dynamic HTML injection, element init, screen
   navigation, topbar, boot, and toast.
═══════════════════════════════════════════════════════════════════ */

'use strict';

import { escHtml } from './utils.js';

export function uiMixin(App) {

    // --- DYNAMICALLY INJECTS MISSING HTML TO PREVENT CRASHES ---
    App.prototype._injectDynamicHTML = function () {
        // 1. Host IP Field
        const hostPortInput = document.getElementById('hostPort');
        if (hostPortInput && !document.getElementById('hostIP')) {
            const hostGroup = hostPortInput.parentElement;
            const ipGroup = document.createElement('div');
            ipGroup.className = 'form-group';
            ipGroup.innerHTML = '<label class="form-label">HOST IP / BIND ADDRESS</label><input type="text" id="hostIP" class="form-input" placeholder="0.0.0.0 or VPN IP" value="0.0.0.0" />';
            hostGroup.parentNode.insertBefore(ipGroup, hostGroup);
        }

        // 2. Loading Overlay
        if (!document.getElementById('loadingOverlay')) {
            const overlay = document.createElement('div');
            overlay.id = 'loadingOverlay';
            overlay.className = 'modal-overlay hidden';
            overlay.style.zIndex = '9999';
            overlay.innerHTML = `<div class="modal-box" style="text-align: center; width: 300px; padding: 40px 20px;"><h2 style="color:var(--green); font-family:var(--font-display); letter-spacing: 0.1em; margin-bottom: 10px;">CONNECTING...</h2><p style="color:var(--text-muted); font-size: 0.8rem;">Waiting for connection</p></div>`;
            document.body.appendChild(overlay);
        }

        // 3. Discord-Style Audio Menus (Mic & Speaker separate)
        if (!document.getElementById('micMenu')) {
            const micMenu = document.createElement('div');
            micMenu.id = 'micMenu';
            micMenu.className = 'context-menu hidden';
            micMenu.style.cssText = 'width: 260px; z-index: 9999;';
            micMenu.innerHTML = `<div style="padding: 6px 12px; font-size: 0.55rem; color: var(--text-muted); letter-spacing:0.1em; font-family:var(--font-display); font-weight:bold;">INPUT DEVICE (MICROPHONE)</div><div id="micMenuInputs" style="max-height:150px; overflow-y:auto;"></div>`;
            document.body.appendChild(micMenu);
        }
        if (!document.getElementById('speakerMenu')) {
            const spkMenu = document.createElement('div');
            spkMenu.id = 'speakerMenu';
            spkMenu.className = 'context-menu hidden';
            spkMenu.style.cssText = 'width: 260px; z-index: 9999;';
            spkMenu.innerHTML = `<div style="padding: 6px 12px; font-size: 0.55rem; color: var(--text-muted); letter-spacing:0.1em; font-family:var(--font-display); font-weight:bold;">OUTPUT DEVICE (SPEAKER)</div><div id="speakerMenuOutputs" style="max-height:150px; overflow-y:auto;"></div>`;
            document.body.appendChild(spkMenu);
        }

        // 4. In-Room Settings Modal (For mid-call PFP/Bio changes)
        if (!document.getElementById('inRoomSettingsModal')) {
            const setMod = document.createElement('div');
            setMod.id = 'inRoomSettingsModal';
            setMod.className = 'modal-overlay hidden';
            setMod.innerHTML = `
        <div class="modal-box" style="width: 380px;">
            <div class="modal-tag">ROOM SETTINGS</div>
            <button class="modal-close" id="settingsCloseBtn">✕</button>
            <div class="profile-edit-avatar-wrap" style="justify-content: center; margin-bottom: 20px; border:none; padding-bottom:0;">
                <div class="avatar-upload-zone small" id="settingsAvatarZone" title="Click to change avatar">
                    <div class="avatar-ring" style="width: 80px; height: 80px;">
                        <img id="settingsAvatarPreview" src="" alt="" class="avatar-img hidden" />
                        <div class="avatar-placeholder" id="settingsAvatarPlaceholder">
                            <svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="8" r="4" stroke="currentColor" stroke-width="1.5"/><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
                        </div>
                    </div>
                    <span class="avatar-label">CHANGE PFP</span>
                </div>
            </div>
            <div class="form-group"><label class="form-label">CALLSIGN</label><input type="text" id="settingsNick" class="form-input" maxlength="24" /></div>
            <div class="form-group"><label class="form-label">BIO SIGNATURE</label><textarea id="settingsBio" class="form-input form-textarea" maxlength="120"></textarea></div>
            <button class="btn btn-primary btn-full" id="settingsSaveBtn" style="margin-top: 15px;"><span class="btn-icon">✔</span> APPLY & SYNC</button>
        </div>`;
            document.body.appendChild(setMod);

            const gearBtn = document.createElement('button');
            gearBtn.className = 'media-btn';
            gearBtn.id = 'roomSettingsBtn';
            gearBtn.title = 'Room Settings';
            gearBtn.innerHTML = '⚙️';
            gearBtn.style.fontSize = '1.1rem';
            const rightBar = document.querySelector('.room-topbar-right');
            if (rightBar) rightBar.prepend(gearBtn);
        }

        // 5. Add Caret arrows to Mic and Deafen buttons
        const addCaret = (btnId) => {
            const btn = document.getElementById(btnId);
            if (!btn) return;
            btn.style.position = 'relative';
            const caret = document.createElement('div');
            caret.innerHTML = '▼';
            caret.style.cssText = 'position:absolute; bottom:2px; right:4px; font-size:10px; color:var(--text-muted); cursor:pointer; padding:2px; z-index: 10;';
            caret.id = btnId + 'Caret';
            btn.appendChild(caret);
        };
        addCaret('micBtn');
        addCaret('deafenBtn');

        // 6. Inject Fullscreen Chat Overlay Panel
        if (!document.getElementById('fsChatPanel')) {
            const fsPanel = document.createElement('div');
            fsPanel.id = 'fsChatPanel';
            fsPanel.style.cssText = 'position:absolute;top:0;right:0;width:280px;height:100%;background:rgba(10,12,16,0.92);backdrop-filter:blur(12px);border-left:1px solid rgba(0,200,83,0.2);display:flex;flex-direction:column;transform:translateX(100%);transition:transform 0.25s cubic-bezier(0.4,0,0.2,1);z-index:100;pointer-events:none;';
            fsPanel.innerHTML = `
            <div style="padding:10px 14px 8px;border-bottom:1px solid rgba(0,200,83,0.15);display:flex;align-items:center;justify-content:space-between;flex-shrink:0;">
                <span style="font-family:var(--font-display);font-size:0.6rem;color:var(--green);letter-spacing:0.15em;font-weight:700;">\u{1F4AC} LIVE CHAT</span>
                <span style="font-family:var(--font-display);font-size:0.46rem;color:var(--text-muted);letter-spacing:0.08em;">→ TO CLOSE</span>
            </div>
            <div id="fsChatMessages" style="flex:1;overflow-y:auto;padding:10px 10px 6px;display:flex;flex-direction:column;gap:8px;scrollbar-width:thin;scrollbar-color:rgba(0,200,83,0.3) transparent;"></div>
            <div style="padding:8px 10px;border-top:1px solid rgba(0,200,83,0.15);display:flex;gap:6px;flex-shrink:0;align-items:center;">
                <button id="fsChatAttach" title="Attach file" style="background:none;border:1px solid rgba(0,200,83,0.3);border-radius:6px;width:30px;height:30px;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;pointer-events:all;color:var(--green);padding:0;">
                    <svg viewBox="0 0 24 24" fill="none" style="width:13px;height:13px;"><path d="M21 12l-8 8a5 5 0 01-7-7L15 4a3 3 0 014 4L10 17a1 1 0 01-1-1l8-8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
                </button>
                <input id="fsChatInput" type="text" placeholder="Transmit message…" autocomplete="off" style="flex:1;background:rgba(255,255,255,0.06);border:1px solid rgba(0,200,83,0.25);border-radius:6px;padding:7px 10px;font-size:0.72rem;color:var(--text-primary);outline:none;font-family:var(--font-body);" />
                <button id="fsChatSend" style="background:var(--green);border:none;border-radius:6px;width:30px;height:30px;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;pointer-events:all;">
                    <svg viewBox="0 0 24 24" fill="none" style="width:13px;height:13px;"><path d="M22 2L11 13" stroke="#000" stroke-width="2.2" stroke-linecap="round"/><path d="M22 2L15 22L11 13L2 9L22 2Z" stroke="#000" stroke-width="2.2" stroke-linejoin="round"/></svg>
                </button>
            </div>`;

            // Sticky tab on the left edge of the panel
            const fsTab = document.createElement('button');
            fsTab.id = 'fsChatTab';
            fsTab.title = 'Toggle chat (← open  ·  → close)';
            fsTab.style.cssText = 'position:absolute;top:50%;left:-27px;transform:translateY(-50%);background:rgba(10,12,16,0.88);border:1px solid rgba(0,200,83,0.4);border-right:none;border-radius:8px 0 0 8px;color:var(--green);font-size:0.85rem;width:27px;height:56px;cursor:pointer;display:none;flex-direction:column;align-items:center;justify-content:center;transition:background 0.15s;pointer-events:all;padding:0;';
            fsTab.innerHTML = '<span id="fsChatTabArrow">◀</span>';
            fsPanel.appendChild(fsTab);

            const videoSection = document.getElementById('videoSection');
            if (videoSection) videoSection.appendChild(fsPanel);
        }

        // 7. Inject Status Button into room topbar
        if (!document.getElementById('myStatusBtn')) {
            const statusBtn = document.createElement('button');
            statusBtn.id = 'myStatusBtn';
            statusBtn.className = 'media-btn status-online';
            statusBtn.title = 'Click to change your status';
            statusBtn.textContent = '●';
            const rightBar = document.querySelector('.room-topbar-right');
            if (rightBar) rightBar.insertBefore(statusBtn, rightBar.firstChild);
        }

        // 8. Inject @mention autocomplete dropdown
        if (!document.getElementById('mentionDropdown')) {
            const md = document.createElement('div');
            md.id = 'mentionDropdown';
            md.style.cssText = 'position:fixed;z-index:99999;background:var(--bg-panel,#1a1d22);border:1px solid rgba(0,200,83,0.4);border-radius:8px;min-width:220px;max-height:220px;overflow-y:auto;box-shadow:0 8px 32px rgba(0,0,0,0.6);display:none;flex-direction:column;padding:4px 0;';
            document.body.appendChild(md);
        }

        // 9. Inject Fullscreen Button
        const closeStreamBtn = document.getElementById('closeStreamBtn');
        if (closeStreamBtn && !document.getElementById('fullscreenStreamBtn')) {
            const fsBtn = document.createElement('button');
            fsBtn.id = 'fullscreenStreamBtn';
            fsBtn.className = 'btn btn-outline';
            fsBtn.style.cssText = 'padding:4px 10px; font-size:0.5rem; letter-spacing:0.1em; margin-right: 10px; border-color: var(--green); color: var(--green); display: flex; align-items: center; justify-content: center;';
            fsBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" style="width:12px; height:12px; margin-right:6px;"><path d="M8 3H5a2 2 0 00-2 2v3m18 0V5a2 2 0 00-2-2h-3m0 18h3a2 2 0 002-2v-3M3 16v3a2 2 0 002 2h3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>FULLSCREEN`;
            closeStreamBtn.parentNode.insertBefore(fsBtn, closeStreamBtn);
        }
    };

    App.prototype._initElements = function () {
        this.screenSetup = document.getElementById('screen-setup');
        this.screenHome = document.getElementById('screen-home');
        this.screenRoom = document.getElementById('screen-room');

        this.setupNick = document.getElementById('setupNick');
        this.setupBio = document.getElementById('setupBio');
        this.avatarZone = document.getElementById('avatarZone');
        this.avatarPreview = document.getElementById('avatarPreview');
        this.avatarPlaceholder = document.getElementById('avatarPlaceholder');
        this.setupSaveBtn = document.getElementById('setupSaveBtn');

        this.topbarUser = document.getElementById('topbarUser');
        this.topbarNick = document.getElementById('topbarNick');
        this.topbarAvatar = document.getElementById('topbarAvatar');
        this.navTabs = document.querySelectorAll('.nav-tab');
        this.panels = document.querySelectorAll('.panel');

        this.hostRoomName = document.getElementById('hostRoomName');
        this.hostPort = document.getElementById('hostPort');
        this.hostPassword = document.getElementById('hostPassword');
        this.hostBtn = document.getElementById('hostBtn');
        this.hostIP = document.getElementById('hostIP');
        this.joinIP = document.getElementById('joinIP');
        this.joinPort = document.getElementById('joinPort');
        this.joinPassword = document.getElementById('joinPassword');
        this.joinBtn = document.getElementById('joinBtn');

        this.hostedList = document.getElementById('hostedList');
        this.savedList = document.getElementById('savedList');

        this.profileNick = document.getElementById('profileNick');
        this.profileBio = document.getElementById('profileBio');
        this.profileSaveBtn = document.getElementById('profileSaveBtn');
        this.displayUID = document.getElementById('displayUID');
        this.profileAvatarZone = document.getElementById('profileAvatarZone');
        this.profileAvatarPreview = document.getElementById('profileAvatarPreview');
        this.profileAvatarPlaceholder = document.getElementById('profileAvatarPlaceholder');

        this.roomNameDisplay = document.getElementById('roomNameDisplay');
        this.roomCodeDisplay = document.getElementById('roomCodeDisplay');
        this.connectionStatus = document.getElementById('connectionStatus');
        this.connectionLabel = document.getElementById('connectionLabel');
        this.leaveRoomBtn = document.getElementById('leaveRoomBtn');
        this.participantCount = document.getElementById('participantCount');
        this.userList = document.getElementById('userList');
        this.chatMessages = document.getElementById('chatMessages');
        this.chatInput = document.getElementById('chatInput');
        this.sendBtn = document.getElementById('sendBtn');
        this.attachBtn = document.getElementById('attachBtn');
        this.uploadStatus = document.getElementById('uploadStatus');

        this.micBtn = document.getElementById('micBtn');
        this.deafenBtn = document.getElementById('deafenBtn');
        this.liveBtn = document.getElementById('liveBtn');

        this.videoSection = document.getElementById('videoSection');
        this.videoCanvas = document.getElementById('videoCanvas');
        this.watchingLabel = document.getElementById('watchingLabel');
        this.closeStreamBtn = document.getElementById('closeStreamBtn');
        this.fullscreenStreamBtn = document.getElementById('fullscreenStreamBtn');

        // Modals
        this.profileModal = document.getElementById('profileModal');
        this.profileModalClose = document.getElementById('profileModalClose');
        this.modalAvatar = document.getElementById('modalAvatar');
        this.modalNick = document.getElementById('modalNick');
        this.modalUID = document.getElementById('modalUID');
        this.modalBio = document.getElementById('modalBio');

        this.streamModal = document.getElementById('streamModal');
        this.streamModalClose = document.getElementById('streamModalClose');
        this.streamSource = document.getElementById('streamSource');
        this.streamRes = document.getElementById('streamRes');
        this.streamFps = document.getElementById('streamFps');
        this.streamStartConfirmBtn = document.getElementById('streamStartConfirmBtn');

        this.hostDisconnectModal = document.getElementById('hostDisconnectModal');
        this.hostDisconnectClose = document.getElementById('hostDisconnectClose');
        this.btnRealShutdown = document.getElementById('btnRealShutdown');
        this.btnMigrateHost = document.getElementById('btnMigrateHost');
        this.btnBgLobby = document.getElementById('btnBgLobby');

        this.secHostPromptModal = document.getElementById('secHostPromptModal');
        this.btnAcceptSecHost = document.getElementById('btnAcceptSecHost');
        this.btnDeclineSecHost = document.getElementById('btnDeclineSecHost');

        this.inRoomSettingsModal = document.getElementById('inRoomSettingsModal');
        this.settingsCloseBtn = document.getElementById('settingsCloseBtn');
        this.settingsAvatarZone = document.getElementById('settingsAvatarZone');
        this.settingsAvatarPreview = document.getElementById('settingsAvatarPreview');
        this.settingsAvatarPlaceholder = document.getElementById('settingsAvatarPlaceholder');
        this.settingsNick = document.getElementById('settingsNick');
        this.settingsBio = document.getElementById('settingsBio');
        this.settingsSaveBtn = document.getElementById('settingsSaveBtn');
        this.roomSettingsBtn = document.getElementById('roomSettingsBtn');
        this.settingsAudioInput = document.getElementById('settingsAudioInput');
        this.settingsAudioOutput = document.getElementById('settingsAudioOutput');

        this.micMenu = document.getElementById('micMenu');
        this.speakerMenu = document.getElementById('speakerMenu');
        this.loadingOverlay = document.getElementById('loadingOverlay');

        this.contextMenu = document.getElementById('contextMenu');
        this.ctxViewProfile = document.getElementById('ctx-view-profile');
        this.ctxMakeSecondary = document.getElementById('ctx-make-secondary');
        this.ctxBan = document.getElementById('ctx-ban');

        this.homeToast = document.getElementById('homeToast');
        this.roomToast = document.getElementById('roomToast');

        this.serverBanner = document.getElementById('serverBanner');
        this.reenterBtn = document.getElementById('reenterBtn');
        this.reenterTextBtn = document.getElementById('reenterTextBtn');
        this.shutdownBtn = document.getElementById('shutdownBtn');
    };

    App.prototype._boot = function () {
        if (!this.config.setup_done) {
            this._showScreen('setup');
        } else {
            this._showScreen('home');
            this._populateTopbar();
            this._renderSavedChannels();
        }
    };

    App.prototype._showScreen = function (name) {
        ['setup', 'home', 'room'].forEach(n => document.getElementById(`screen-${n}`).classList.remove('active'));
        document.getElementById(`screen-${name}`).classList.add('active');
        if (name === 'home') {
            this._renderSavedChannels();
        }
    };

    App.prototype._populateTopbar = function () {
        this.topbarNick.textContent = this.config.nickname || 'User';
        if (this.config.dp_dataurl) {
            this.topbarAvatar.innerHTML = `<img src="${this.config.dp_dataurl}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" />`;
        } else {
            this.topbarAvatar.textContent = (this.config.nickname || 'U')[0].toUpperCase();
        }
    };

    App.prototype._escHtml = function (str) {
        return escHtml(str);
    };

    App.prototype.showToast = function (context, msg, isError = false) {
        const el = context === 'room' ? this.roomToast : this.homeToast;
        el.textContent = msg;
        el.className = `toast show${isError ? ' error' : ''}`;
        clearTimeout(el._timer);
        el._timer = setTimeout(() => { el.classList.remove('show'); el.classList.add('hidden'); }, 2500);
    };

    // ── Core UI event bindings (nav tabs, setup save, profile save, avatar, global clicks) ──
    App.prototype._bindCoreEvents = function () {
        // Avatar zone clicks
        this.avatarZone.addEventListener('click', () => {
            eel.py_change_avatar()((b64) => {
                if (b64) {
                    this.config.dp_dataurl = b64;
                    this.avatarPreview.src = b64;
                    this.avatarPreview.classList.remove('hidden');
                    this.avatarPlaceholder.classList.add('hidden');
                }
            });
        });

        this.profileAvatarZone.addEventListener('click', () => {
            eel.py_change_avatar()((b64) => {
                if (b64) {
                    this.config.dp_dataurl = b64;
                    this.profileAvatarPreview.src = b64;
                    this.profileAvatarPreview.classList.remove('hidden');
                    this.profileAvatarPlaceholder.classList.add('hidden');
                    eel.py_save_config(this.config)();
                    this._populateTopbar();
                    this.showToast('home', 'AVATAR UPDATED');
                }
            });
        });

        this.setupSaveBtn.addEventListener('click', () => {
            const nick = this.setupNick.value.trim();
            const bio = this.setupBio.value.trim();
            if (!nick) return;
            this.config.nickname = nick;
            this.config.bio = bio;
            this.config.setup_done = true;
            eel.py_save_config(this.config)();
            this._boot();
        });

        this.profileSaveBtn.addEventListener('click', () => {
            const nick = this.profileNick.value.trim();
            if (!nick) return;
            this.config.nickname = nick;
            this.config.bio = this.profileBio.value.trim();
            eel.py_save_config(this.config)();
            this._populateTopbar();
            this.showToast('home', 'IDENTITY UPDATED');
        });

        this.topbarUser.addEventListener('click', () => {
            const profileTab = document.querySelector('.nav-tab[data-panel="panel-profile"]');
            if (profileTab) profileTab.click();
        });

        this.navTabs.forEach(tab => {
            tab.addEventListener('click', () => {
                this.navTabs.forEach(t => t.classList.remove('active'));
                document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
                tab.classList.add('active');
                document.getElementById(tab.dataset.panel).classList.add('active');
                if (tab.dataset.panel === 'panel-profile') {
                    this.profileNick.value = this.config.nickname;
                    this.profileBio.value = this.config.bio || "";
                    this.displayUID.textContent = this.config.uid;
                    if (this.config.dp_dataurl) {
                        this.profileAvatarPreview.src = this.config.dp_dataurl;
                        this.profileAvatarPreview.classList.remove('hidden');
                        this.profileAvatarPlaceholder.classList.add('hidden');
                    }
                }
            });
        });

        // Handle global clicks to close context menus and profile modal
        document.addEventListener('click', (e) => {
            // Close mention dropdown on outside click
            if (!e.target.closest('#mentionDropdown') && e.target !== this.chatInput) {
                this._mentionClose();
            }
            // Close Audio/Right-click menus
            if (!e.target.closest('.context-menu') && e.target.id !== 'micBtnCaret' && e.target.id !== 'deafenBtnCaret') {
                if (this.contextMenu) this.contextMenu.classList.add('hidden');
                if (this.micMenu) this.micMenu.classList.add('hidden');
                if (this.speakerMenu) this.speakerMenu.classList.add('hidden');
                const msgMenu = document.getElementById('msgContextMenu');
                if (msgMenu) msgMenu.classList.add('hidden');
                const statusMenu = document.getElementById('statusMenu');
                if (statusMenu && !e.target.closest('#myStatusBtn')) statusMenu.classList.add('hidden');
            }

            // Close Profile Modal if clicked outside of it
            if (this.profileModal && !this.profileModal.classList.contains('hidden')) {
                if (!e.target.closest('.modal-box') && !e.target.closest('.user-item') && !e.target.closest('.msg-avatar') && e.target.id !== 'ctx-view-profile') {
                    this._closeProfileModal();
                }
            }
        });

        if (this.profileModalClose) {
            this.profileModalClose.addEventListener('click', () => {
                this._closeProfileModal();
            });
        }

        if (this.ctxViewProfile) {
            this.ctxViewProfile.addEventListener('click', () => {
                const u = Array.from(document.querySelectorAll('.user-item')).find(el => el.dataset.uid === this._contextTarget);
                if (u) {
                    const rect = u.getBoundingClientRect();
                    this._openProfileModal(this._contextTarget, rect.right + 15, Math.max(10, rect.top - 20));
                }
            });
        }

        if (this.ctxMakeSecondary) {
            this.ctxMakeSecondary.addEventListener('click', () => {
                eel.py_request_secondary(this._contextTarget)();
                this.contextMenu.classList.add('hidden');
            });
        }
    };
}
