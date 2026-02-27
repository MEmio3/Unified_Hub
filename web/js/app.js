/* ═══════════════════════════════════════════════════════════════════
   UNIFIED HUB — APP.JS  (ES6 Module Entry Point)
   Eel Bridge — Python does the logic, JS does the rendering.
   
   This file defines the slim App class, applies all mixins,
   creates the singleton instance, and imports the Eel bridge.
═══════════════════════════════════════════════════════════════════ */

'use strict';

// ── Import all mixin modules ────────────────────────────────────────────────
import { uiMixin } from './ui.js';
import { audioMixin } from './audio.js';
import { chatMixin } from './chat.js';
import { fsChatMixin } from './fsChat.js';
import { mentionsMixin } from './mentions.js';
import { mediaMixin } from './media.js';
import { roomsMixin } from './rooms.js';
import { profileMixin } from './profile.js';
import { statusMixin } from './status.js';
import { notificationsMixin } from './notifications.js';
import { wsClientMixin } from './wsClient.js';
import { rtcClientMixin } from './rtcClient.js';

// ── Import Eel bridge (side-effect: registers eel.expose functions) ─────────
import './eelBridge.js';


// ═══════════════════════════════════════════════════════════════════
//  App Class — constructor only, all methods added by mixins
// ═══════════════════════════════════════════════════════════════════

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

        // WebRTC state
        this._rtcMicMuted = false;
        this._rtcDeafened = false;
        this._textOnlyMode = false;
        this._dpCache = {};

        this._injectDynamicHTML();
        this._initElements();
        this._bindEvents();

        eel.py_get_config()((conf) => {
            this.config = conf;
            this._boot();
        });
    }

    // ── Master event binder — calls each module's bind method ──
    _bindEvents() {
        this._bindCoreEvents();
        this._bindAudioEvents();
        this._bindChatEvents();
        this._bindFsChatEvents();
        this._bindMediaEvents();
        this._bindRoomEvents();
        this._bindProfileEvents();
        this._bindStatusEvents();
        this._bindNotificationEvents();
    }
}


// ═══════════════════════════════════════════════════════════════════
//  Apply all mixins to App prototype
// ═══════════════════════════════════════════════════════════════════

uiMixin(App);
audioMixin(App);
chatMixin(App);
fsChatMixin(App);
mentionsMixin(App);
mediaMixin(App);
roomsMixin(App);
profileMixin(App);
statusMixin(App);
notificationsMixin(App);
wsClientMixin(App);
rtcClientMixin(App);


// ═══════════════════════════════════════════════════════════════════
//  Bootstrap — create singleton on DOM ready
// ═══════════════════════════════════════════════════════════════════

document.addEventListener('DOMContentLoaded', () => { window._app = new App(); });
