/* ═══════════════════════════════════════════════════════════════════
   EEL BRIDGE — Python ↔ JS glue.
   Every eel.expose() function delegates to window._app so the
   Python backend can trigger JS rendering at any time.

   THIS FILE IS IMPORTED FOR SIDE-EFFECTS ONLY (no exports).
   The eel.expose() calls register on the global `eel` object.

   ━━━ ORIGINAL 10 FUNCTIONS (preserved verbatim) ━━━
   js_on_chat_received, js_update_user_list, js_set_user_speaking,
   js_render_video, js_upload_status, js_on_room_accepted,
   js_rebuild_controls_as_host, js_show_secondary_prompt,
   js_delete_message, js_status_updated

   ━━━ NEW FUNCTIONS (WebRTC / WebSocket architecture) ━━━
   js_ws_send            – Python asks browser to forward a message
                           over the browser's own WebSocket connection
   js_set_mic_state      – Python tells browser to mute/unmute the
                           local WebRTC audio track
   js_set_deafen_state   – Python tells browser to deafen/undeafen
                           (mute all remote audio)
   js_set_audio_device   – Python tells browser to switch mic/speaker
                           via WebRTC replaceTrack / setSinkId
   js_set_user_volume    – Python tells browser to set per-user volume
                           via GainNode on the remote audio track
═══════════════════════════════════════════════════════════════════ */

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   ORIGINAL 10 — preserved from the pre-WebRTC codebase
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */

eel.expose(js_on_chat_received);
function js_on_chat_received(uid, nick, msg, dp, b64_img, msg_id) {
    if (window._app) window._app.onChatReceived(uid, nick, msg, dp, b64_img, msg_id || '');
}

eel.expose(js_update_user_list);
function js_update_user_list(users) {
    if (window._app) window._app.updateUserListUI(users);
}

eel.expose(js_set_user_speaking);
function js_set_user_speaking(uid) {
    if (window._app) window._app.setUserSpeaking(uid, true);
}

eel.expose(js_render_video);
function js_render_video(b64) {
    if (window._app && window._app.videoCanvas) {
        window._app.videoCanvas.src = "data:image/jpeg;base64," + b64;
    }
}

eel.expose(js_upload_status);
function js_upload_status(isUploading, filename) {
    if (window._app) window._app.setUploadStatus(isUploading, filename);
}

eel.expose(js_on_room_accepted);
function js_on_room_accepted(code, name) {
    if (window._app) {
        const app = window._app;
        clearTimeout(app.joinTimeout);
        if (app.loadingOverlay) app.loadingOverlay.classList.add('hidden');
        if (app.roomCodeDisplay) app.roomCodeDisplay.textContent = code;
        if (app.roomNameDisplay) app.roomNameDisplay.textContent = name;
        app._enterRoom(name, code, false, app._textOnlyMode || false);

        if (!app.currentRoomIsHost) {
            if (!app._textOnlyMode) {
                app._saveCurrentChannel(name, app.joinPort.value, app.joinPassword.value, code, 'join');
            }
        }
    }
}

eel.expose(js_rebuild_controls_as_host);
function js_rebuild_controls_as_host() {
    if (window._app) {
        window._app.currentRoomIsHost = true;
        document.querySelectorAll('.host-only').forEach(el => el.classList.remove('hidden'));
    }
}

eel.expose(js_show_secondary_prompt);
function js_show_secondary_prompt() {
    if (window._app && window._app.secHostPromptModal) {
        window._app.secHostPromptModal.classList.remove('hidden');
    }
}

eel.expose(js_delete_message);
function js_delete_message(msg_id) {
    if (window._app) window._app.onMessageDeleted(msg_id);
}

eel.expose(js_status_updated);
function js_status_updated(uid, status) {
    if (window._app) window._app.onStatusUpdated(uid, status);
}

eel.expose(js_on_react);
function js_on_react(msg_id, reactions) {
    if (window._app) window._app._onMsgReact(msg_id, reactions);
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   NEW 5 — added for the WebSocket + WebRTC architecture
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */

/**
 * js_ws_send — Python asks the browser to send a raw JSON string
 * over the browser's own WebSocket (used by CLIENT mode, where
 * Python doesn't hold a socket — the browser does).
 */
eel.expose(js_ws_send);
function js_ws_send(jsonStr) {
    if (window._app && window._app._ws && window._app._ws.readyState === WebSocket.OPEN) {
        window._app._ws.send(jsonStr);
    }
}

/**
 * js_set_mic_state — Python canonical mute toggle result.
 * true = muted, false = unmuted.
 * Browser mirrors this on the local WebRTC audio track.
 */
eel.expose(js_set_mic_state);
function js_set_mic_state(isMuted) {
    if (window._app && typeof window._app._rtcSetMicEnabled === 'function') {
        window._app._rtcSetMicEnabled(!isMuted);
    }
}

/**
 * js_set_deafen_state — Python canonical deafen toggle result.
 * true = deafened, false = undeafened.
 * Browser mutes/unmutes all remote audio elements.
 */
eel.expose(js_set_deafen_state);
function js_set_deafen_state(isDeafened) {
    if (window._app && typeof window._app._rtcSetDeafened === 'function') {
        window._app._rtcSetDeafened(isDeafened);
    }
}

/**
 * js_set_audio_device — Python forwards a device-swap request.
 * The browser calls getUserMedia with the new deviceId (for input)
 * or setSinkId on remote <audio> elements (for output).
 */
eel.expose(js_set_audio_device);
function js_set_audio_device(deviceIndex, isInput) {
    if (!window._app) return;
    if (isInput && typeof window._app._rtcSwitchMic === 'function') {
        window._app._rtcSwitchMic(String(deviceIndex));
    } else if (!isInput && typeof window._app._rtcSwitchSpeaker === 'function') {
        window._app._rtcSwitchSpeaker(String(deviceIndex));
    }
}

/**
 * js_set_user_volume — Python forwards per-user volume (0.0–2.0).
 * Browser applies via GainNode on the remote WebRTC track.
 */
eel.expose(js_set_user_volume);
function js_set_user_volume(uid, volume) {
    if (window._app && typeof window._app._rtcSetUserVolume === 'function') {
        window._app._rtcSetUserVolume(uid, volume);
    }
}
