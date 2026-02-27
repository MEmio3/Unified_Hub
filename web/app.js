/* ═══════════════════════════════════════════════════════════════════
   ELECTRON CHROME — titlebar IPC
   navigator.userAgent always contains "Electron" inside Electron.
   Stamps body.is-electron so the CSS bar becomes visible.
═══════════════════════════════════════════════════════════════════ */
(function(){
  if(navigator.userAgent.indexOf('Electron')===-1) return;
  function init(){
    document.body.classList.add('is-electron');
    function w(id,fn){
      var el=document.getElementById(id);
      if(!el) return;
      el.addEventListener('click',function(e){
        e.preventDefault(); e.stopPropagation();
        if(window.electronAPI && window.electronAPI[fn]) window.electronAPI[fn]();
      });
    }
    w('ec-min',   'minimize');
    w('ec-max',   'maximize');
    w('ec-close', 'closeApp');
  }
  document.body ? init() : document.addEventListener('DOMContentLoaded', init, {once:true});
})();

/* ═══════════════════════════════════════════════════════
   UNIFIED HUB — APP.JS
   Eel Bridge — Python does the logic, JS does the rendering.
═══════════════════════════════════════════════════════ */

'use strict';

class App {
  constructor() {
    this.config = {};
    this.currentRoomIsHost = false;
    this._contextTarget = null;
    this._contextMsgId = null;
    this.joinTimeout = null;
    this.hoverShowTimer = null;
    this.hoverHideTimer = null;
    this.originalNicks = {}; // Stores the unchangeable HashID for every user
    this._myStatus = 'online';
    this._notificationsMuted = false;
    this._lastActivity = Date.now();
    this._windowFocused = true;   // Real OS focus — document.hasFocus() lies in Eel
    
    this._injectDynamicHTML();
    this._initElements();
    this._bindEvents();

    eel.py_get_config()((conf) => {
      this.config = conf;
      this._boot();
    });
  }

  playTone(type) {
    try {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext) return;
        const ctx = new AudioContext();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        
        const now = ctx.currentTime;
        
        if (type === 'mute' || type === 'deafen') {
            osc.type = 'sine';
            osc.frequency.setValueAtTime(300, now);
            osc.frequency.exponentialRampToValueAtTime(150, now + 0.15);
            gain.gain.setValueAtTime(0.1, now);
            gain.gain.exponentialRampToValueAtTime(0.01, now + 0.15);
            osc.start(now);
            osc.stop(now + 0.15);
        } else if (type === 'unmute' || type === 'undeafen') {
            osc.type = 'sine';
            osc.frequency.setValueAtTime(300, now);
            osc.frequency.exponentialRampToValueAtTime(600, now + 0.15);
            gain.gain.setValueAtTime(0.1, now);
            gain.gain.exponentialRampToValueAtTime(0.01, now + 0.15);
            osc.start(now);
            osc.stop(now + 0.15);
        } else if (type === 'join') {
            osc.type = 'square';
            osc.frequency.setValueAtTime(440, now);
            osc.frequency.setValueAtTime(660, now + 0.1);
            gain.gain.setValueAtTime(0.05, now);
            gain.gain.exponentialRampToValueAtTime(0.01, now + 0.2);
            osc.start(now);
            osc.stop(now + 0.2);
        } else if (type === 'leave') {
            osc.type = 'square';
            osc.frequency.setValueAtTime(660, now);
            osc.frequency.setValueAtTime(440, now + 0.1);
            gain.gain.setValueAtTime(0.05, now);
            gain.gain.exponentialRampToValueAtTime(0.01, now + 0.2);
            osc.start(now);
            osc.stop(now + 0.2);
        }
    } catch(e) { }
  }

  _generateChannelUID() {
      // Only use alphanumeric chars — special chars like * : ? " < > | \ / break Windows filenames
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
      let result = '';
      for (let i = 0; i < 20; i++) result += chars[Math.floor(Math.random() * chars.length)];
      return result;
  }

  // --- DYNAMICALLY INJECTS MISSING HTML TO PREVENT CRASHES ---
  _injectDynamicHTML() {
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
        if(rightBar) rightBar.prepend(gearBtn);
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
  }

  _initElements() {
    this.screenSetup = document.getElementById('screen-setup');
    this.screenHome  = document.getElementById('screen-home');
    this.screenRoom  = document.getElementById('screen-room');

    this.setupNick   = document.getElementById('setupNick');
    this.setupBio    = document.getElementById('setupBio');
    this.avatarZone  = document.getElementById('avatarZone');
    this.avatarPreview = document.getElementById('avatarPreview');
    this.avatarPlaceholder = document.getElementById('avatarPlaceholder');
    this.setupSaveBtn = document.getElementById('setupSaveBtn');

    this.topbarUser   = document.getElementById('topbarUser');
    this.topbarNick   = document.getElementById('topbarNick');
    this.topbarAvatar = document.getElementById('topbarAvatar');
    this.navTabs = document.querySelectorAll('.nav-tab');
    this.panels  = document.querySelectorAll('.panel');

    this.hostRoomName = document.getElementById('hostRoomName');
    this.hostPort     = document.getElementById('hostPort');
    this.hostPassword = document.getElementById('hostPassword');
    this.hostBtn      = document.getElementById('hostBtn');
    this.hostIP       = document.getElementById('hostIP');
    this.joinIP       = document.getElementById('joinIP');
    this.joinPort     = document.getElementById('joinPort');
    this.joinPassword = document.getElementById('joinPassword');
    this.joinBtn      = document.getElementById('joinBtn');
    
    this.hostedList   = document.getElementById('hostedList');
    this.savedList    = document.getElementById('savedList');

    this.profileNick          = document.getElementById('profileNick');
    this.profileBio           = document.getElementById('profileBio');
    this.profileSaveBtn       = document.getElementById('profileSaveBtn');
    this.displayUID           = document.getElementById('displayUID');
    this.profileAvatarZone    = document.getElementById('profileAvatarZone');
    this.profileAvatarPreview = document.getElementById('profileAvatarPreview');
    this.profileAvatarPlaceholder = document.getElementById('profileAvatarPlaceholder');

    this.roomNameDisplay  = document.getElementById('roomNameDisplay');
    this.roomCodeDisplay  = document.getElementById('roomCodeDisplay');
    this.connectionStatus = document.getElementById('connectionStatus');
    this.connectionLabel  = document.getElementById('connectionLabel');
    this.leaveRoomBtn     = document.getElementById('leaveRoomBtn');
    this.participantCount = document.getElementById('participantCount');
    this.userList         = document.getElementById('userList');
    this.chatMessages     = document.getElementById('chatMessages');
    this.chatInput        = document.getElementById('chatInput');
    this.sendBtn          = document.getElementById('sendBtn');
    this.attachBtn        = document.getElementById('attachBtn');
    this.uploadStatus     = document.getElementById('uploadStatus');

    this.micBtn    = document.getElementById('micBtn');
    this.deafenBtn = document.getElementById('deafenBtn');
    this.liveBtn   = document.getElementById('liveBtn');
    
    this.videoSection = document.getElementById('videoSection');
    this.videoCanvas = document.getElementById('videoCanvas');
    this.watchingLabel = document.getElementById('watchingLabel');
    this.closeStreamBtn = document.getElementById('closeStreamBtn');
    this.fullscreenStreamBtn = document.getElementById('fullscreenStreamBtn');

    // Modals
    this.profileModal      = document.getElementById('profileModal');
    this.profileModalClose = document.getElementById('profileModalClose');
    this.modalAvatar       = document.getElementById('modalAvatar');
    this.modalNick         = document.getElementById('modalNick');
    this.modalUID          = document.getElementById('modalUID');
    this.modalBio          = document.getElementById('modalBio');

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
    this.settingsAudioInput  = document.getElementById('settingsAudioInput');
    this.settingsAudioOutput = document.getElementById('settingsAudioOutput');

    this.micMenu = document.getElementById('micMenu');
    this.speakerMenu = document.getElementById('speakerMenu');
    this.loadingOverlay = document.getElementById('loadingOverlay');

    this.contextMenu        = document.getElementById('contextMenu');
    this.ctxViewProfile     = document.getElementById('ctx-view-profile');
    this.ctxMakeSecondary   = document.getElementById('ctx-make-secondary');
    this.ctxBan             = document.getElementById('ctx-ban');

    this.homeToast = document.getElementById('homeToast');
    this.roomToast = document.getElementById('roomToast');
    
    this.serverBanner = document.getElementById('serverBanner');
    this.reenterBtn     = document.getElementById('reenterBtn');
    this.reenterTextBtn = document.getElementById('reenterTextBtn');
    this.shutdownBtn    = document.getElementById('shutdownBtn');
  }

  // --- AUDIO CONTEXT MENUS (DISCORD STYLE) ---
  async _showAudioMenu(type, e, anchorBtn) {
    e.preventDefault();
    try {
        await navigator.mediaDevices.getUserMedia({ audio: true });
        const devices = await navigator.mediaDevices.enumerateDevices();
        
        let targetMenu, targetContainer, targetKind;
        if (type === 'mic') {
            targetMenu = this.micMenu;
            targetContainer = document.getElementById('micMenuInputs');
            targetKind = 'audioinput';
            this.speakerMenu.classList.add('hidden');
        } else {
            targetMenu = this.speakerMenu;
            targetContainer = document.getElementById('speakerMenuOutputs');
            targetKind = 'audiooutput';
            this.micMenu.classList.add('hidden');
        }
        
        targetContainer.innerHTML = '';
        let found = false;
        
        devices.forEach(d => {
            if (d.kind !== targetKind) return;
            found = true;
            const item = document.createElement('div');
            item.className = 'context-item';
            item.style.fontSize = '0.75rem';
            item.style.padding = '8px 12px';
            item.textContent = d.label || `Device ${d.deviceId.slice(0,5)}...`;
            
            item.onclick = () => {
                this.showToast('room', `SELECTED: ${item.textContent}`);
                targetMenu.classList.add('hidden');
                // Automatically unmute/undeafen!
                if (type === 'mic' && this.micBtn.classList.contains('muted')) this.micBtn.click();
                if (type === 'speaker' && this.deafenBtn.classList.contains('deafened')) this.deafenBtn.click();
            };
            targetContainer.appendChild(item);
        });
        
        if(!found) targetContainer.innerHTML = '<div class="context-item" style="color:var(--text-muted);">No Devices Found</div>';
        
        targetMenu.classList.remove('hidden');
        
        const rect = anchorBtn.getBoundingClientRect();
        let topPos = rect.top - targetMenu.offsetHeight - 10;
        if(topPos < 0) topPos = rect.bottom + 10; 
        
        let leftPos = rect.left;
        if(leftPos + 260 > window.innerWidth) leftPos = window.innerWidth - 270;
        
        targetMenu.style.left = leftPos + 'px';
        targetMenu.style.top  = topPos + 'px';
        
    } catch(err) {
        this.showToast('room', 'MIC PERMISSION DENIED', true);
    }
  }

  _bindEvents() {
    // Media Dropdowns
    document.getElementById('micBtnCaret').addEventListener('click', (e) => this._showAudioMenu('mic', e, this.micBtn));
    this.micBtn.addEventListener('contextmenu', (e) => this._showAudioMenu('mic', e, this.micBtn));
    document.getElementById('deafenBtnCaret').addEventListener('click', (e) => this._showAudioMenu('speaker', e, this.deafenBtn));
    this.deafenBtn.addEventListener('contextmenu', (e) => this._showAudioMenu('speaker', e, this.deafenBtn));

    // Fullscreen Listeners
    if (this.fullscreenStreamBtn) {
        this.fullscreenStreamBtn.addEventListener('click', () => {
            if (!document.fullscreenElement) {
                if (this.videoSection.requestFullscreen) {
                    this.videoSection.requestFullscreen().catch(err => console.warn("Fullscreen error:", err));
                }
            } else {
                if (document.exitFullscreen) {
                    document.exitFullscreen();
                }
            }
        });
    }

    document.addEventListener('fullscreenchange', () => {
        const fsTab = document.getElementById('fsChatTab');
        if (document.fullscreenElement === this.videoSection) {
            if (this.fullscreenStreamBtn) {
                this.fullscreenStreamBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" style="width:12px; height:12px; margin-right:6px;"><path d="M8 3v3a2 2 0 01-2 2H3m18 0h-3a2 2 0 01-2-2V3m0 18v-3a2 2 0 012-2h3M3 16h3a2 2 0 012 2v3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>EXIT FULLSCREEN`;
                this.fullscreenStreamBtn.style.borderColor = 'var(--red)';
                this.fullscreenStreamBtn.style.color = 'var(--red)';
            }
            this.videoSection.style.maxHeight = '100%';
            this.videoSection.style.height = '100%';
            // Show the chat tab in fullscreen
            if (fsTab) { fsTab.style.display = 'flex'; }
        } else {
            if (this.fullscreenStreamBtn) {
                this.fullscreenStreamBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" style="width:12px; height:12px; margin-right:6px;"><path d="M8 3H5a2 2 0 00-2 2v3m18 0V5a2 2 0 00-2-2h-3m0 18h3a2 2 0 002-2v-3M3 16v3a2 2 0 002 2h3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>FULLSCREEN`;
                this.fullscreenStreamBtn.style.borderColor = 'var(--green)';
                this.fullscreenStreamBtn.style.color = 'var(--green)';
            }
            this.videoSection.style.maxHeight = '50%';
            this.videoSection.style.height = 'auto';
            // Hide & close the chat panel when leaving fullscreen
            this._fsChatClose();
            if (fsTab) { fsTab.style.display = 'none'; }
        }
    });

    if (this.videoCanvas) {
        this.videoCanvas.addEventListener('dblclick', () => {
            if (this.fullscreenStreamBtn) this.fullscreenStreamBtn.click();
        });
        this.videoCanvas.style.cursor = 'pointer';
        this.videoCanvas.title = 'Double-click to toggle Fullscreen';
    }

    // In-Room Settings
    if (this.roomSettingsBtn) {
        this.roomSettingsBtn.addEventListener('click', () => {
            this.settingsNick.value = this.config.nickname || '';
            this.settingsBio.value = this.config.bio || '';
            if(this.config.dp_dataurl) {
                this.settingsAvatarPreview.src = this.config.dp_dataurl;
                this.settingsAvatarPreview.classList.remove('hidden');
                this.settingsAvatarPlaceholder.classList.add('hidden');
            } else {
                this.settingsAvatarPreview.classList.add('hidden');
                this.settingsAvatarPlaceholder.classList.remove('hidden');
            }
            // Populate audio device dropdowns
            if (this.settingsAudioInput && this.settingsAudioOutput) {
                eel.py_get_audio_devices()((devs) => {
                    if (!devs) return;
                    const populate = (select, list, savedIndex) => {
                        const cur = select.value;
                        select.innerHTML = '';
                        list.forEach(d => {
                            const o = document.createElement('option');
                            o.value = d.index;
                            o.textContent = d.name;
                            select.appendChild(o);
                        });
                        // Restore previously chosen device
                        if (savedIndex !== undefined) select.value = String(savedIndex);
                        else select.value = cur || '-1';
                    };
                    populate(this.settingsAudioInput,  devs.inputs,  this._savedInputDevice);
                    populate(this.settingsAudioOutput, devs.outputs, this._savedOutputDevice);
                });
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
            if(nick) this.config.nickname = nick;
            this.config.bio = this.settingsBio.value.trim();
            eel.py_save_config(this.config)();
            this._populateTopbar();

            // Apply audio device changes
            if (this.settingsAudioInput) {
                const idx = parseInt(this.settingsAudioInput.value);
                this._savedInputDevice = idx;
                eel.py_set_audio_device(idx, true)();
            }
            if (this.settingsAudioOutput) {
                const idx = parseInt(this.settingsAudioOutput.value);
                this._savedOutputDevice = idx;
                eel.py_set_audio_device(idx, false)();
            }

            this.showToast('room', 'SETTINGS APPLIED');
            this.inRoomSettingsModal.classList.add('hidden');
        });
    }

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
      const bio  = this.setupBio.value.trim();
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

    this.hostBtn.addEventListener('click', () => {
      const name = this.hostRoomName.value.trim() || 'Unnamed Room';
      const port = this.hostPort.value || "25565";
      const pwd = this.hostPassword.value.trim();
      this.currentRoomIsHost = true;
      
      let prevCode = this.hostBtn.dataset.rehostCode || null;
      let channelUid = this.hostBtn.dataset.channelUid || null;
      
      if (!channelUid) {
          const existing = (this.config.saved_channels || []).find(c => c.mode === 'host' && c.name === name && String(c.port) === String(port));
          if (existing) {
              prevCode = existing.code;
              channelUid = existing.channelUid || existing.code;
          } else {
              channelUid = this._generateChannelUID();
          }
      }

      this.chatMessages.innerHTML = '';
      this.userList.innerHTML = '';
      this.originalNicks = {};

      navigator.mediaDevices.getUserMedia({ audio: true }).catch(()=>{}); 

      const msgEl = this.onSystemMessage(`Hosting on port ${port}<span id="hostAnimDots">.</span>`, true);
      let dots = 1;
      const anim = setInterval(() => {
          const el = document.getElementById('hostAnimDots');
          if(!el) { clearInterval(anim); return; }
          dots = (dots % 3) + 1;
          el.textContent = '.'.repeat(dots);
      }, 400);

      eel.py_start_host(name, port, pwd, prevCode, channelUid)((result) => {
          clearInterval(anim);
          // Support both old string return and new {code, history} object
          const roomCode = (result && typeof result === 'object') ? result.code : result;
          const history  = (result && typeof result === 'object' && Array.isArray(result.history)) ? result.history : [];
          
          if (msgEl) {
              msgEl.innerHTML = `✅ HOSTED USING PORT ${port}`;
              msgEl.style.color = "var(--green)";
              msgEl.style.fontWeight = "bold";
          }
          this._enterRoom(name, roomCode, true);
          
          // Replay chat history reliably inside the callback — no race condition
          history.forEach(m => this.onChatReceived(m.uid, m.nick, m.msg, m.dp, m.b64_img, m.msg_id || ''));
          
          this.hostBtn.dataset.rehostCode = ''; 
          this.hostBtn.dataset.channelUid = ''; 
          this._saveCurrentChannel(name, port, pwd, roomCode, 'host', channelUid); 
      });
    });

    this.joinBtn.addEventListener('click', () => {
      const ip = this.joinIP.value.trim();
      const port = this.joinPort.value || "25565";
      const pwd = this.joinPassword.value.trim();
      if (!ip) return;
      this.currentRoomIsHost = false;
      
      this.chatMessages.innerHTML = '';
      this.userList.innerHTML = '';
      this.originalNicks = {};
      
      this.loadingOverlay.classList.remove('hidden');
      
      this.joinTimeout = setTimeout(() => {
          this.loadingOverlay.classList.add('hidden');
          this.showToast('home', 'CONNECTION TIMED OUT', true);
      }, 5000);

      navigator.mediaDevices.getUserMedia({ audio: true }).catch(()=>{});
      eel.py_start_client(ip, port, pwd)();
    });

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
                if (items[idx]) { items[idx].classList.add('focused'); items[idx].scrollIntoView({block:'nearest'}); }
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
            // Render immediately in chat — no thread race condition
            const { type, path, filename, b64 } = result;
            let msg;
            if (type === 'image')      msg = `[IMAGE_PREVIEW]|${path}`;
            else if (type === 'video') msg = `[VIDEO_PREVIEW]|${path}|`;
            else                       msg = `📎 Shared a file: '${filename}'`;
            this.onChatReceived(
                this.config.uid,
                this.config.nickname,
                msg,
                this.config.dp_dataurl || '',
                b64 || ''
            );
        });
    });

    // ── HOST DISCONNECT FLOW ──
    this.leaveRoomBtn.addEventListener('click', () => {
      if (this.currentRoomIsHost) {
          this.hostDisconnectModal.classList.remove('hidden');
      } else {
          eel.py_disconnect(true)();
          this._showScreen('home');
          this.videoSection.classList.add('hidden');
          this._renderSavedChannels();
      }
    });

    this.hostDisconnectClose.addEventListener('click', () => this.hostDisconnectModal.classList.add('hidden'));
    
    this.btnRealShutdown.addEventListener('click', () => {
        eel.py_disconnect(true)();
        this._showScreen('home');
        this.serverBanner.classList.add('hidden');
        this.hostDisconnectModal.classList.add('hidden');
        this.videoSection.classList.add('hidden');
        this._renderSavedChannels(); 
    });

    this.btnBgLobby.addEventListener('click', () => {
        eel.py_disconnect(false)();
        this._showScreen('home');
        this.serverBanner.classList.remove('hidden');
        this.hostDisconnectModal.classList.add('hidden');
        this.videoSection.classList.add('hidden');
        this._renderSavedChannels();
    });

    this.btnMigrateHost.addEventListener('click', () => {
        eel.py_migrate_server()((success) => {
            if (success) {
                this._showScreen('home');
                this.hostDisconnectModal.classList.add('hidden');
                this.videoSection.classList.add('hidden');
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

    this.reenterBtn.addEventListener('click', () => {
        this.chatMessages.innerHTML = '';
        this.userList.innerHTML = '';
        
        eel.py_reenter_vc()((roomInfo) => {
            if(roomInfo) {
                this.roomNameDisplay.textContent = roomInfo.name;
                this.roomCodeDisplay.textContent = roomInfo.code;
                this.connectionStatus.classList.add('connected');
                this.connectionLabel.textContent = 'HOST — ACTIVE';
                document.querySelectorAll('.host-only').forEach(el => el.classList.remove('hidden'));
                
                this._showScreen('room');
                this.serverBanner.classList.add('hidden');
            }
        });
    });

    // TEXT ONLY re-enter — was never wired up, fixed here
    this.reenterTextBtn.addEventListener('click', () => {
        this.chatMessages.innerHTML = '';
        this.userList.innerHTML = '';

        eel.py_reenter_text_only()((roomInfo) => {
            if (roomInfo) {
                this.roomNameDisplay.textContent = roomInfo.name;
                this.roomCodeDisplay.textContent = roomInfo.code;
                this.connectionStatus.classList.add('connected');
                this.connectionLabel.textContent = '💬 TEXT ONLY';
                document.querySelectorAll('.host-only').forEach(el => el.classList.remove('hidden'));

                this._enterRoom(roomInfo.name, roomInfo.code, true, true);
                this.serverBanner.classList.add('hidden');

                if (roomInfo.history && roomInfo.history.length) {
                    roomInfo.history.forEach(m => {
                        this.onChatReceived(m.uid, m.nick, m.msg, m.dp || '', m.b64_img || '', m.msg_id || '');
                    });
                }
            }
        });
    });
    
    this.shutdownBtn.addEventListener('click', () => {
        eel.py_disconnect(true)();
        this.serverBanner.classList.add('hidden');
        this.showToast('home', 'SERVER SHUTDOWN SUCCESS');
        this._renderSavedChannels();
    });

    this.micBtn.addEventListener('click', (e) => {
      if (e.target.id === 'micBtnCaret') return; 
      eel.py_toggle_mic()((isMuted) => {
        this.micBtn.classList.toggle('muted', isMuted);
        this.micBtn.querySelector('.icon-mic').classList.toggle('hidden', isMuted);
        this.micBtn.querySelector('.icon-mic-off').classList.toggle('hidden', !isMuted);
        this.showToast('room', isMuted ? 'MIC MUTED' : 'MIC LIVE');
        this.playTone(isMuted ? 'mute' : 'unmute');
      });
    });

    this.deafenBtn.addEventListener('click', (e) => {
      if (e.target.id === 'deafenBtnCaret') return;
      eel.py_toggle_deafen()((isDeaf) => {
        this.deafenBtn.classList.toggle('deafened', isDeaf);
        this.deafenBtn.querySelector('.icon-deaf').classList.toggle('hidden', isDeaf);
        this.deafenBtn.querySelector('.icon-deaf-off').classList.toggle('hidden', !isDeaf);
        if (isDeaf) {
            this.micBtn.classList.add('muted');
            this.micBtn.querySelector('.icon-mic').classList.add('hidden');
            this.micBtn.querySelector('.icon-mic-off').classList.remove('hidden');
        }
        this.showToast('room', isDeaf ? 'DEAFENED' : 'UNDEAFENED');
        this.playTone(isDeaf ? 'deafen' : 'undeafen');
      });
    });

    // ── STREAMING MODAL ──
    this.liveBtn.addEventListener('click', () => {
      if (this.liveBtn.classList.contains('live')) {
          eel.py_toggle_stream("720p", "30", "monitor:1")((started) => {
              this.liveBtn.classList.remove('live');
              this.showToast('room', 'SCREEN SHARE ENDED');
          });
      } else {
          // Show modal immediately with a loading state, then fill previews
          if(this.streamModal) this.streamModal.classList.remove('hidden');
          this._selectedStreamSource = 'monitor:1';
          this._renderStreamPreviews();
      }
    });

    if (this.streamStartConfirmBtn) {
        this.streamStartConfirmBtn.addEventListener('click', () => {
            const res = this.streamRes.value;
            const fps = this.streamFps.value;
            const src = this._selectedStreamSource || 'monitor:1';

            eel.py_toggle_stream(res, fps, src)((started) => {
                if (started) {
                    this.liveBtn.classList.add('live');
                    this.showToast('room', 'SCREEN SHARE ACTIVE');
                    this.streamModal.classList.add('hidden');

                    eel.py_watch_stream(this.config.uid)();
                    this.watchingLabel.textContent = `WATCHING YOUR STREAM`;
                    this.videoSection.classList.remove('hidden');
                }
            });
        });
    }

    if (this.closeStreamBtn) {
        this.closeStreamBtn.addEventListener('click', () => {
            eel.py_stop_watching()();
            this.videoSection.classList.add('hidden');
        });
    }

    if (this.streamModalClose) {
        this.streamModalClose.addEventListener('click', () => {
            this.streamModal.classList.add('hidden');
        });
    }

    if (this.profileModalClose) {
        this.profileModalClose.addEventListener('click', () => {
            this._closeProfileModal();
        });
    }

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
            // Ignore clicks if they were on the modal itself, the avatar (which opens it), or the view profile context menu
            if (!e.target.closest('.modal-box') && !e.target.closest('.user-item') && !e.target.closest('.msg-avatar') && e.target.id !== 'ctx-view-profile') {
                this._closeProfileModal();
            }
        }
    });
    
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

    // ── FULLSCREEN CHAT PANEL wiring ──────────────────────────────────────────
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
        if (act && ['INPUT','TEXTAREA'].includes(act.tagName) && act.id !== 'fsChatInput') return;
        if (e.key === 'ArrowLeft')  { e.preventDefault(); this._fsChatOpen(); }
        if (e.key === 'ArrowRight') { e.preventDefault(); this._fsChatClose(); }
    });

    // ── NOTIFICATION BELL ──
    const notifBtn = document.getElementById('notifBtn');
    if (notifBtn) {
        notifBtn.addEventListener('click', () => {
            this._notificationsMuted = !this._notificationsMuted;
            notifBtn.classList.toggle('notif-muted', this._notificationsMuted);
            this.showToast('room', this._notificationsMuted ? '🔕 NOTIFICATIONS MUTED' : '🔔 NOTIFICATIONS ON');
        });
    }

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

    // ── MESSAGE CONTEXT MENU ──
    const ctxMsgDelete = document.getElementById('ctx-msg-delete');
    const ctxMsgCopy   = document.getElementById('ctx-msg-copy');
    if (ctxMsgDelete) {
        ctxMsgDelete.addEventListener('click', () => {
            if (this._contextMsgId) {
                eel.py_delete_message(this._contextMsgId)();
            }
            const menu = document.getElementById('msgContextMenu');
            if (menu) menu.classList.add('hidden');
            this._contextMsgId = null;
        });
    }
    if (ctxMsgCopy) {
        ctxMsgCopy.addEventListener('click', () => {
            if (this._contextMsgText) {
                navigator.clipboard.writeText(this._contextMsgText).catch(() => {});
                this.showToast('room', 'COPIED TO CLIPBOARD');
            }
            const menu = document.getElementById('msgContextMenu');
            if (menu) menu.classList.add('hidden');
        });
    }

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

    // ── INIT NOTIFICATIONS ──
    this._initNotifications();
  }

  // ── Fullscreen Chat helpers ─────────────────────────────────────────────────
  _fsChatOpen() {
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
  }

  _fsChatClose() {
    const panel = document.getElementById('fsChatPanel');
    const arrow = document.getElementById('fsChatTabArrow');
    if (!panel) return;
    panel.dataset.open = '0';
    panel.style.transform = 'translateX(100%)';
    panel.style.pointerEvents = 'none';
    if (arrow) arrow.textContent = '◀';
  }

  _fsChatToggle() {
    const panel = document.getElementById('fsChatPanel');
    if (!panel) return;
    panel.dataset.open === '1' ? this._fsChatClose() : this._fsChatOpen();
  }

  _fsChatSend() {
    const inp = document.getElementById('fsChatInput');
    if (!inp) return;
    const text = inp.value.trim();
    if (!text) return;
    inp.value = '';
    // Re-use the main chat input send path so the message goes through Python
    const mainInput = document.getElementById('chatInput');
    if (mainInput) {
        mainInput.value = text;
        document.getElementById('sendBtn').click();
    }
  }

  // Mirror a chat message into the fullscreen chat panel
  _fsChatAppend(nick, msg, isMine, dp, b64_img) {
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
            im.addEventListener('click', () => { const w = window.open(); if(w) w.document.write('<img src="'+b64_img+'" style="max-width:100%;"/>'); });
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
  }
  // ─── STATUS SYSTEM ──────────────────────────────────────────────────────────
  _setStatus(status) {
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
            dot.style.boxShadow  = status === 'online' ? `0 0 8px ${statusColors[status]}` : 'none';
            dot.style.animation  = status === 'online' ? '' : 'none';
        }
        if (lbl) lbl.textContent = statusLabels[status] || 'ONLINE';
    }
    // Broadcast via Python if connected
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
  }

  _showStatusMenu(x, y) {
    const menu = document.getElementById('statusMenu');
    if (!menu) return;
    menu.classList.remove('hidden');
    const vw = window.innerWidth, vh = window.innerHeight;
    menu.style.left = Math.min(x, vw - 200) + 'px';
    menu.style.top  = Math.min(y, vh - 170) + 'px';
  }

  onStatusUpdated(uid, status) {
    // Update the data-status attribute on the user-item
    const item = this.userList && this.userList.querySelector(`[data-uid="${uid}"]`);
    if (item) {
        item.dataset.status = status;
        const dot = item.querySelector('.user-status-dot');
        if (dot) {
            dot.className = `user-status-dot user-status-${status}`;
        }
    }
  }

  // ─── NOTIFICATIONS ──────────────────────────────────────────────────────────
  _initNotifications() {
    if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
    }
    // document.hasFocus() always returns true inside the Eel Chrome shell even
    // when minimised, so we maintain our own flag using window blur/focus events.
    window.addEventListener('blur',  () => { this._windowFocused = false; });
    window.addEventListener('focus', () => { this._windowFocused = true;  });
  }

  _notifyNewMessage(nick, msg) {
    if (this._notificationsMuted) return;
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
        } catch(e) {}
    }
  }

  // ─── MESSAGE DELETION ───────────────────────────────────────────────────────
  onMessageDeleted(msg_id) {
    const el = this.chatMessages && this.chatMessages.querySelector(`[data-msg-id="${msg_id}"]`);
    if (el) {
        el.classList.add('deleting');
        setTimeout(() => el.remove(), 220);
    }
  }

  _boot() {
    if (!this.config.setup_done) {
      this._showScreen('setup');
    } else {
      this._showScreen('home');
      this._populateTopbar();
      this._renderSavedChannels();
    }
  }

  _showScreen(name) {
    ['setup', 'home', 'room'].forEach(n => document.getElementById(`screen-${n}`).classList.remove('active'));
    document.getElementById(`screen-${name}`).classList.add('active');
    if (name === 'home') {
        this._renderSavedChannels(); 
    }
  }

  _populateTopbar() {
    this.topbarNick.textContent = this.config.nickname || 'User';
    if (this.config.dp_dataurl) {
      this.topbarAvatar.innerHTML = `<img src="${this.config.dp_dataurl}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" />`;
    } else {
      this.topbarAvatar.textContent = (this.config.nickname || 'U')[0].toUpperCase();
    }
  }

  _renderSavedChannels() {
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
                <div class="recent-item-name">${this._escHtml(ch.name || 'Unknown Room')}</div>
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
                const ch   = channels.find(c => c.code === code);
                if (!ch) return;
                if (btn.classList.contains('running')) {
                    this.showToast('home', '✅ SERVER ALREADY RUNNING');
                    return;
                }
                btn.disabled = true;
                btn.classList.add('launching');
                const prevCode   = ch.code;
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
                const ch   = channels.find(c => c.code === code);
                if (!ch) return;
                if (ch.mode === 'host') {
                    this.chatMessages.innerHTML = '';
                    this.userList.innerHTML = '';
                    this.originalNicks = {};
                    this.currentRoomIsHost = true;
                    const prevCode   = ch.code;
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
                        const history  = (result && typeof result === 'object' && Array.isArray(result.history)) ? result.history : [];
                        if (msgEl) { msgEl.innerHTML = `✅ HOSTED USING PORT ${ch.port}`; msgEl.style.color = 'var(--green)'; msgEl.style.fontWeight = 'bold'; }
                        this._enterRoom(ch.name, roomCode, true, false);
                        history.forEach(m => this.onChatReceived(m.uid, m.nick, m.msg, m.dp, m.b64_img, m.msg_id || ''));
                        this._saveCurrentChannel(ch.name, ch.port, ch.password || '', roomCode, 'host', channelUid);
                    });
                } else {
                    this.joinIP.value = ch.ip;
                    this.joinPort.value = ch.port;
                    this.joinPassword.value = ch.password || '';
                    this.joinBtn.click();
                }
            });
        });

        // ── Host Text-Only enter ──────────────────────────────────────────────
        container.querySelectorAll('[data-launch-host-text]').forEach(btn => {
            btn.addEventListener('click', () => {
                const code = btn.dataset.launchHostText;
                const ch   = channels.find(c => c.code === code);
                if (!ch) return;
                this.chatMessages.innerHTML = '';
                this.userList.innerHTML = '';
                this.originalNicks = {};
                this.currentRoomIsHost = true;
                const prevCode   = ch.code;
                const channelUid = ch.channelUid || ch.code;
                const msgEl = this.onSystemMessage(`Starting server on port ${ch.port} (text only)…`, true);
                eel.py_start_host(ch.name, ch.port, ch.password || '', prevCode, channelUid, true)((result) => {
                    const roomCode = (result && typeof result === 'object') ? result.code : result;
                    const history  = (result && typeof result === 'object' && Array.isArray(result.history)) ? result.history : [];
                    if (msgEl) { msgEl.innerHTML = `✅ SERVER ACTIVE — TEXT ONLY`; msgEl.style.color = 'var(--green)'; }
                    this._enterRoom(ch.name, roomCode, true, true);
                    history.forEach(m => this.onChatReceived(m.uid, m.nick, m.msg, m.dp, m.b64_img, m.msg_id || ''));
                    this._saveCurrentChannel(ch.name, ch.port, ch.password || '', roomCode, 'host', channelUid);
                });
            });
        });

        // ── Client Text-Only join ─────────────────────────────────────────────
        container.querySelectorAll('[data-launch-text]').forEach(btn => {
            btn.addEventListener('click', () => {
                const ch = channels.find(c => c.code === btn.dataset.launchText);
                if (!ch) return;
                this.chatMessages.innerHTML = '';
                this.userList.innerHTML = '';
                this.originalNicks = {};
                this._textOnlyMode = true;
                this.loadingOverlay.classList.remove('hidden');
                this.joinTimeout = setTimeout(() => {
                    this.loadingOverlay.classList.add('hidden');
                    this.showToast('home', 'CONNECTION TIMED OUT', true);
                }, 5000);
                eel.py_start_client_text_only(ch.ip, ch.port, ch.password || '')();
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

    // Async-ping each saved join channel to show if it's online
    const allItems = [...(this.hostedList ? this.hostedList.querySelectorAll('.recent-item[data-ch-ip]') : []),
                      ...(this.savedList   ? this.savedList.querySelectorAll('.recent-item[data-ch-ip]') : [])];
    allItems.forEach(item => {
        const ip   = item.dataset.chIp;
        const port = item.dataset.chPort;
        if (!ip || !port) return;
        const dot  = item.querySelector('.channel-ping-dot');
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
  }

  _saveCurrentChannel(name, port, password, code, mode, existingUid = null) {
      let channelUid = existingUid;
      if (mode === 'host' && !channelUid) {
          channelUid = this._generateChannelUID();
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
  }

  _enterRoom(name, code, isHost, textOnly = false) {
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
        if(isHost) el.classList.remove('hidden');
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
        else          { el.style.display = ''; }
    });

    this._showScreen('room');
  }

  _sendMessage() {
    const text = this.chatInput.value.trim();
    if (!text) return;
    this.chatInput.value = '';
    eel.py_send_chat(text)();
  }

  onChatReceived(uid, nick, msg, dp, b64_img, msg_id) {
    if (uid === "SYSTEM") {
        this.onSystemMessage(msg);
        return;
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
        else           this._notifyNewMessage(nick, msg);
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
        this._contextMsgId   = group.dataset.msgId || null;
        this._contextMsgText = group.dataset.msgText || '';
        // Show delete only for own messages
        const delItem = document.getElementById('ctx-msg-delete');
        if (delItem) delItem.style.display = (uid === this.config.uid && msg_id) ? '' : 'none';
        menu.classList.remove('hidden');
        const vw = window.innerWidth, vh = window.innerHeight;
        menu.style.left = (e.clientX + 160 > vw ? e.clientX - 160 : e.clientX) + 'px';
        menu.style.top  = (e.clientY + 90  > vh ? e.clientY - 90  : e.clientY) + 'px';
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
    content.innerHTML = `<div class="msg-header"><span class="msg-nick">${this._escHtml(nick)}</span><span class="msg-time">${time}</span></div>`;

    let bodyEl = document.createElement('div');
    
    if (msg.startsWith('[IMAGE_PREVIEW]|')) {
        const src = b64_img || msg.split('|')[1];
        bodyEl.className = 'msg-bubble';
        bodyEl.innerHTML = `<strong>📷 Image Sent</strong><br><img src="${src}" class="msg-image" style="margin-top:6px; cursor:pointer;" />`;
        bodyEl.querySelector('img').addEventListener('click', () => eel.py_open_file(msg.split('|')[1])());
    } else if (msg.startsWith('[VIDEO_PREVIEW]|')) {
        const vidPath = msg.split('|')[1];
        bodyEl.className = 'msg-bubble';
        if (b64_img) {
            bodyEl.innerHTML = `<strong>🎬 Video Sent</strong><br><img src="${b64_img}" class="msg-image" style="margin-top:6px; cursor:pointer;" title="Click to play video" />`;
        } else {
            bodyEl.innerHTML = `<strong>🎬 Video Sent</strong><br><span style="color:var(--text-muted); font-size:0.7rem; cursor:pointer;">(Click to play video)</span>`;
        }
        bodyEl.style.cursor = 'pointer';
        bodyEl.addEventListener('click', () => eel.py_open_file(vidPath)());
    } else if (msg.includes('📎 Shared a file:')) {
        bodyEl.className = 'msg-bubble';
        bodyEl.innerHTML = msg;
        bodyEl.style.color = "var(--amber)";
    } else {
        bodyEl.className = 'msg-bubble';
        // Highlight @mentions — wrap in a styled span
        const myNick2 = (this.config.nickname || '').toLowerCase();
        const highlighted = this._escHtml(msg).replace(
            /(@[\w-￿]+)/g,
            (m) => {
                const isSelfMention = myNick2.length > 0 &&
                                      m.toLowerCase() === '@' + myNick2;
                return `<span class="mention-tag${isSelfMention ? ' mention-me' : ''}">${m}</span>`;
            }
        );
        bodyEl.innerHTML = highlighted;
        if (isMention) bodyEl.classList.add('mention-highlight');
    }

    content.appendChild(bodyEl);
    group.appendChild(avatarEl);
    group.appendChild(content);
    this.chatMessages.appendChild(group);
    
    requestAnimationFrame(() => {
        this.chatMessages.scrollTop = this.chatMessages.scrollHeight;
    });

    // Mirror to fullscreen chat panel
    this._fsChatAppend(nick, msg, isMine, dp, b64_img);
  }

  onSystemMessage(msg, isHTML = false) {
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
  }

  updateUserListUI(users) {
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
        if(u.isHost) badgeHTML += `<span class="user-badge">HOST</span>`;
        
        item.innerHTML = `
            <div class="user-avatar-wrap">
                <div class="user-avatar">${avatarHTML}</div>
                <span class="user-status-dot user-status-${statusVal}" title="Status: ${statusVal}"></span>
            </div>
            <span class="user-nick">${this._escHtml(u.nick)}</span>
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
            this.contextMenu.style.top  = (e.clientY + 100 > vh ? e.clientY - 100 : e.clientY) + 'px';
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
  }

  setUserSpeaking(uid, speaking) {
    const item = this.userList.querySelector(`[data-uid="${uid}"]`);
    if (item) {
        item.classList.add('speaking');
        clearTimeout(item._speakTimer);
        item._speakTimer = setTimeout(() => item.classList.remove('speaking'), 500);
    }
  }

  setUploadStatus(isUploading, filename) {
      if(isUploading) {
          this.uploadStatus.style.display = 'inline';
          this.uploadStatus.style.color = 'var(--amber)';
          this.uploadStatus.textContent = `⏳ Uploading...`;
      } else {
          this.uploadStatus.style.color = 'var(--green)';
          this.uploadStatus.textContent = `✅ Sent!`;
          setTimeout(() => { this.uploadStatus.style.display = 'none'; }, 2000);
      }
  }

  _resetProfileInactivityTimer() {
      clearTimeout(this.profileInactivityTimer);
      this.profileInactivityTimer = setTimeout(() => {
          this._closeProfileModal();
      }, 10000); // 10 seconds of inactivity triggers auto-close
  }

  _openProfileModal(uid, x = null, y = null) {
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
    this.modalUID.textContent  = `HashID: ${hashId}`;
    this.modalBio.textContent  = peer.bio || '—';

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
    const statusLabel  = statusLabels[statusVal] || 'ONLINE';
    const statusColor  = statusColors[statusVal]  || 'var(--green)';

    const modalStatusEl  = this.profileModal.querySelector('#modalStatus');
    const modalStatusDot = this.profileModal.querySelector('.modal-status .status-dot');
    const modalStatusRow = this.profileModal.querySelector('.modal-status');
    if (modalStatusEl)  modalStatusEl.textContent = statusLabel;
    if (modalStatusDot) {
        modalStatusDot.style.background   = statusColor;
        modalStatusDot.style.boxShadow    = statusVal === 'online' ? `0 0 8px ${statusColor}` : 'none';
        modalStatusDot.style.animation    = statusVal === 'online' ? '' : 'none';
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
    const volLabel  = volSliderWrap.querySelector('.modal-vol-label');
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
            eel.py_set_user_volume(peer.uid, pct / 100)();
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
             // Push left of avatar if it overflows right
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
  }

  _renderStreamPreviews() {
    const box = this.streamModal.querySelector('.modal-box');

    // Always destroy old picker so captures are fresh every open
    const oldWrap  = box.querySelector('#streamPickerWrap');
    const oldLabel = box.querySelector('#streamPickerLabel');
    if (oldWrap)  oldWrap.remove();
    if (oldLabel) oldLabel.remove();

    // Hide the original source-select dropdown row once
    const srcRow = this.streamModal.querySelector('.form-group');
    if (srcRow) srcRow.style.display = 'none';

    // ── Label ─────────────────────────────────────────────────────────────────
    const label = document.createElement('div');
    label.id = 'streamPickerLabel';
    label.className = 'form-label';
    label.style.cssText = 'margin-bottom:6px; display:block;';
    label.textContent = 'CAPTURE SOURCE';

    // ── Grid ──────────────────────────────────────────────────────────────────
    const grid = document.createElement('div');
    grid.id = 'streamPickerWrap';
    grid.style.cssText = `display:grid; grid-template-columns:repeat(auto-fill,minmax(148px,1fr)); gap:8px; max-height:280px; overflow-y:auto; padding:4px 2px; margin-bottom:12px;`;
    grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:30px;color:var(--text-muted);font-family:var(--font-display);font-size:0.6rem;letter-spacing:0.1em;">⏳ CAPTURING PREVIEWS...</div>`;

    // Insert before first visible form-group (res/fps rows)
    const resGroup = Array.from(this.streamModal.querySelectorAll('.form-group')).find(g => g.style.display !== 'none');
    if (resGroup) { box.insertBefore(grid, resGroup); box.insertBefore(label, grid); }
    else          { box.appendChild(label); box.appendChild(grid); }

    eel.py_get_screen_previews()((sources) => {
        grid.innerHTML = '';
        if (!sources || !sources.length) {
            grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:20px;color:var(--text-muted);font-size:0.7rem;">No screens found</div>`;
            return;
        }

        sources.forEach((src, i) => {
            const card = document.createElement('div');
            card.dataset.srcId = src.id;
            const isFirst = i === 0;
            card.style.cssText = `border:2px solid ${isFirst ? 'var(--green)' : 'rgba(255,255,255,0.08)'}; border-radius:8px; cursor:pointer; overflow:hidden; background:var(--bg-tertiary,#1a1d22); transition:border-color 0.15s,box-shadow 0.15s; position:relative; ${isFirst ? 'box-shadow:0 0 0 3px rgba(0,200,83,0.25);' : ''}`;
            if (isFirst) this._selectedStreamSource = src.id;

            card.innerHTML = src.thumb
                ? `<img src="${src.thumb}" style="width:100%;height:82px;object-fit:cover;display:block;background:#000;" />`
                : `<div style="height:82px;display:flex;align-items:center;justify-content:center;background:rgba(0,200,83,0.04);"><svg viewBox="0 0 24 24" fill="none" style="width:32px;height:32px;opacity:0.35;"><rect x="2" y="4" width="20" height="16" rx="2" stroke="var(--green)" stroke-width="1.5"/><path d="M2 8h20" stroke="var(--green)" stroke-width="1.5"/></svg></div>`;
            card.innerHTML += `<div style="padding:5px 7px;font-size:0.58rem;font-family:var(--font-display);color:var(--text-secondary);letter-spacing:0.06em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${this._escHtml(src.name)}">${this._escHtml(src.name)}</div>`;

            card.addEventListener('mouseenter', () => { if (card.style.borderColor !== 'var(--green)') card.style.borderColor = 'rgba(0,200,83,0.4)'; });
            card.addEventListener('mouseleave', () => { if (card.style.borderColor !== 'var(--green)') card.style.borderColor = 'rgba(255,255,255,0.08)'; });
            card.addEventListener('click', () => {
                grid.querySelectorAll('[data-src-id]').forEach(c => { c.style.borderColor = 'rgba(255,255,255,0.08)'; c.style.boxShadow = 'none'; });
                card.style.borderColor = 'var(--green)';
                card.style.boxShadow = '0 0 0 3px rgba(0,200,83,0.25)';
                this._selectedStreamSource = src.id;
            });

            grid.appendChild(card);
        });
    });
  }

  // ─── @MENTION AUTOCOMPLETE ──────────────────────────────────────────────────
  _mentionOnInput(e, inputEl) {
    const val = inputEl.value;
    const pos = inputEl.selectionStart;
    // Find the @ token that the cursor is currently inside
    const before = val.slice(0, pos);
    const atMatch = before.match(/@(\S*)$/);
    if (!atMatch) { this._mentionClose(); return; }
    const query = atMatch[1].toLowerCase();

    // Collect users from sidebar
    const users = [];
    if (this.userList) {
        this.userList.querySelectorAll('.user-item').forEach(el => {
            const nickEl = el.querySelector('.user-nick');
            if (!nickEl) return;
            const nick = nickEl.textContent.replace(' ✦', '').trim();
            const uid  = el.dataset.uid;
            if (uid === (this.config && this.config.uid)) return; // don't mention yourself
            if (!query || nick.toLowerCase().startsWith(query)) {
                users.push({ nick, uid });
            }
        });
    }

    if (!users.length) { this._mentionClose(); return; }

    const drop = document.getElementById('mentionDropdown');
    if (!drop) return;
    drop.innerHTML = '';
    users.forEach((u, i) => {
        const opt = document.createElement('div');
        opt.className = 'mention-option' + (i === 0 ? ' focused' : '');
        opt.dataset.nick = u.nick;
        opt.style.cssText = 'padding:7px 14px;cursor:pointer;font-size:0.8rem;display:flex;align-items:center;gap:8px;color:var(--text-primary);transition:background 0.1s;';
        opt.innerHTML = `<span style="color:var(--green);font-weight:bold;">@</span><span>${this._escHtml(u.nick)}</span>`;
        opt.addEventListener('mouseenter', () => {
            drop.querySelectorAll('.mention-option').forEach(o => o.classList.remove('focused'));
            opt.classList.add('focused');
        });
        opt.addEventListener('click', () => {
            // Replace the @query token with the chosen nick
            const v    = inputEl.value;
            const p    = inputEl.selectionStart;
            const pre  = v.slice(0, p);
            const post = v.slice(p);
            const newPre = pre.replace(/@(\S*)$/, '@' + u.nick + ' ');
            inputEl.value = newPre + post;
            inputEl.selectionStart = inputEl.selectionEnd = newPre.length;
            inputEl.focus();
            this._mentionClose();
        });
        drop.appendChild(opt);
    });

    // Position above the input field
    const rect = inputEl.getBoundingClientRect();
    drop.style.display = 'flex';
    drop.style.flexDirection = 'column';
    const dropH = Math.min(users.length * 37 + 8, 220);
    drop.style.left  = rect.left + 'px';
    drop.style.width = rect.width + 'px';
    drop.style.top   = (rect.top - dropH - 6) + 'px';
  }

  _mentionClose() {
    const drop = document.getElementById('mentionDropdown');
    if (drop) drop.style.display = 'none';
  }

  _closeProfileModal() {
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
  }

  _escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  showToast(context, msg, isError = false) {
    const el = context === 'room' ? this.roomToast : this.homeToast;
    el.textContent = msg;
    el.className = `toast show${isError ? ' error' : ''}`;
    clearTimeout(el._timer);
    el._timer = setTimeout(() => { el.classList.remove('show'); el.classList.add('hidden'); }, 2500);
  }
}

document.addEventListener('DOMContentLoaded', () => { window._app = new App(); });

eel.expose(js_on_chat_received);
function js_on_chat_received(uid, nick, msg, dp, b64_img, msg_id) {
    if(window._app) window._app.onChatReceived(uid, nick, msg, dp, b64_img, msg_id || '');
}

eel.expose(js_update_user_list);
function js_update_user_list(users) {
    if(window._app) window._app.updateUserListUI(users);
}

eel.expose(js_set_user_speaking);
function js_set_user_speaking(uid) {
    if(window._app) window._app.setUserSpeaking(uid, true);
}

eel.expose(js_render_video);
function js_render_video(b64) {
    if(window._app && window._app.videoCanvas) {
        window._app.videoCanvas.src = "data:image/jpeg;base64," + b64;
    }
}

eel.expose(js_upload_status);
function js_upload_status(isUploading, filename) {
    if(window._app) window._app.setUploadStatus(isUploading, filename);
}

eel.expose(js_on_room_accepted);
function js_on_room_accepted(code, name) {
    if(window._app) {
        const app = window._app;
        clearTimeout(app.joinTimeout);
        app.loadingOverlay.classList.add('hidden');
        app.roomCodeDisplay.textContent = code;
        app.roomNameDisplay.textContent = name;
        app._enterRoom(name, code, false, app._textOnlyMode || false);

        if(!app.currentRoomIsHost) {
            // Only save join channel if connected via voice (text-only is ephemeral)
            if (!app._textOnlyMode) {
                app._saveCurrentChannel(name, app.joinPort.value, app.joinPassword.value, code, 'join');
            }
        }
    }
}

eel.expose(js_rebuild_controls_as_host);
function js_rebuild_controls_as_host() {
    if(window._app) {
        window._app.currentRoomIsHost = true;
        document.querySelectorAll('.host-only').forEach(el => el.classList.remove('hidden'));
    }
}

eel.expose(js_show_secondary_prompt);
function js_show_secondary_prompt() {
    if(window._app) window._app.secHostPromptModal.classList.remove('hidden');
}

eel.expose(js_delete_message);
function js_delete_message(msg_id) {
    if(window._app) window._app.onMessageDeleted(msg_id);
}

eel.expose(js_status_updated);
function js_status_updated(uid, status) {
    if(window._app) window._app.onStatusUpdated(uid, status);
}