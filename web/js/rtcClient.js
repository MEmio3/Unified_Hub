/* ═══════════════════════════════════════════════════════════════════
   RTC CLIENT MODULE — WebRTC voice via the Host's aiortc SFU
   ═════════════════════════════════════════════════════════════════

   100 % OFFLINE:  iceServers: []
   No STUN, no TURN, no cloud.  Pure LAN / Intranet.

   Flow
   ────
   1.  getUserMedia({audio: true})   → local mic stream
   2.  new RTCPeerConnection         → add local audio track
   3.  createOffer → send over WS    → server responds with answer
   4.  ontrack events                → attach remote audio to <audio> elements
   5.  Server may renegotiate        → when new peers join, we get new tracks

   Provides
   ────────
   _rtcConnect()           – start voice
   _rtcDisconnect()        – hang up
   _rtcSetMicEnabled(bool) – mute / unmute local mic track
   _rtcSetDeafened(bool)   – mute / unmute all remote audio
   _rtcSwitchMic(deviceId) – hot-swap mic device
   _rtcSetUserVolume(uid, vol) – per-user volume (future, once track labelling is added)
   _rtcOnAnswer(msg)       – handle SDP answer from SFU
   _rtcOnRenegotiate(msg)  – handle renegotiation offer from SFU
═══════════════════════════════════════════════════════════════════ */

'use strict';

export function rtcClientMixin(App) {

    /* ────────────────────────────────────────────────────────────────
       CONNECT — request mic, build PeerConnection, send offer
       ──────────────────────────────────────────────────────────────── */
    App.prototype._rtcConnect = async function () {
        try {
            await this._rtcGetMic();
        } catch (err) {
            console.warn('[RTC] Mic access denied or unavailable:', err.message);
            this.onSystemMessage('⚠️ Microphone unavailable — joining voice-less.');
            // Continue without mic — we can still receive others' audio
        }

        this._rtcCreatePC();
        await this._rtcSendOffer();
    };

    /* ────────────────────────────────────────────────────────────────
       DISCONNECT — tear down everything
       ──────────────────────────────────────────────────────────────── */
    App.prototype._rtcDisconnect = function () {
        // Stop local mic
        if (this._rtcLocalStream) {
            this._rtcLocalStream.getTracks().forEach(t => t.stop());
            this._rtcLocalStream = null;
        }

        // Close PeerConnection
        if (this._rtcPC) {
            try { this._rtcPC.close(); } catch (e) { }
            this._rtcPC = null;
        }

        // Remove all remote <audio> elements
        if (this._rtcRemoteAudios) {
            this._rtcRemoteAudios.forEach(el => {
                try { el.srcObject = null; el.remove(); } catch (e) { }
            });
            this._rtcRemoteAudios = [];
        }

        // Clear speaking detection
        if (this._rtcSpeakingInterval) {
            clearInterval(this._rtcSpeakingInterval);
            this._rtcSpeakingInterval = null;
        }
        if (this._rtcAudioCtx) {
            try { this._rtcAudioCtx.close(); } catch (e) { }
            this._rtcAudioCtx = null;
        }

        this._rtcMicSender = null;
        console.log('[RTC] Disconnected');
    };

    /* ────────────────────────────────────────────────────────────────
       GET MIC — getUserMedia with optional deviceId
       ──────────────────────────────────────────────────────────────── */
    App.prototype._rtcGetMic = async function (deviceId) {
        const constraints = {
            audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
            },
            video: false,
        };
        if (deviceId && deviceId !== '-1') {
            constraints.audio.deviceId = { exact: deviceId };
        }

        this._rtcLocalStream = await navigator.mediaDevices.getUserMedia(constraints);

        // Start speaking detection on the local mic
        this._rtcStartSpeakingDetection();

        console.log('[RTC] Mic acquired');
    };

    /* ────────────────────────────────────────────────────────────────
       CREATE PEERCONNECTION
       ──────────────────────────────────────────────────────────────── */
    App.prototype._rtcCreatePC = function () {
        // Clean up old PC if exists
        if (this._rtcPC) {
            try { this._rtcPC.close(); } catch (e) { }
        }

        this._rtcPC = new RTCPeerConnection({
            iceServers: [],           // 100% offline — LAN only
            iceTransportPolicy: 'all',
        });

        if (!this._rtcRemoteAudios) this._rtcRemoteAudios = [];

        // ── Add local mic track ─────────────────────────────────────
        if (this._rtcLocalStream) {
            const audioTrack = this._rtcLocalStream.getAudioTracks()[0];
            if (audioTrack) {
                this._rtcMicSender = this._rtcPC.addTrack(audioTrack, this._rtcLocalStream);
                // Apply current mute state
                audioTrack.enabled = !this._rtcMicMuted;
            }
        }

        // ── Receive remote tracks ───────────────────────────────────
        this._rtcPC.ontrack = (event) => {
            console.log('[RTC] Remote track received:', event.track.kind);

            if (event.track.kind === 'audio') {
                const stream = event.streams[0] || new MediaStream([event.track]);
                this._rtcPlayRemoteAudio(stream);
            }
        };

        // ── ICE candidate → bundle into SDP (aiortc does this too) ──
        this._rtcPC.onicecandidate = (event) => {
            if (event.candidate) {
                // Send trickle ICE (optional — aiortc bundles in SDP)
                this._wsSend({
                    type: 'webrtc_ice',
                    candidate: event.candidate.candidate,
                    sdpMid: event.candidate.sdpMid,
                    sdpMLineIndex: event.candidate.sdpMLineIndex,
                });
            }
        };

        // ── Connection state logging ────────────────────────────────
        this._rtcPC.oniceconnectionstatechange = () => {
            const state = this._rtcPC ? this._rtcPC.iceConnectionState : 'unknown';
            console.log('[RTC] ICE state:', state);
            if (state === 'connected' || state === 'completed') {
                this.onSystemMessage('🎙️ Voice connected');
            } else if (state === 'failed') {
                console.error('[RTC] ICE connection failed');
                this.onSystemMessage('⚠️ Voice connection failed — check network');
            } else if (state === 'disconnected') {
                console.warn('[RTC] ICE disconnected — may recover…');
            }
        };

        this._rtcPC.onconnectionstatechange = () => {
            const state = this._rtcPC ? this._rtcPC.connectionState : 'unknown';
            console.log('[RTC] Connection state:', state);
        };
    };

    /* ────────────────────────────────────────────────────────────────
       SEND OFFER — create SDP offer and send via WebSocket
       ──────────────────────────────────────────────────────────────── */
    App.prototype._rtcSendOffer = async function () {
        if (!this._rtcPC) return;

        try {
            const offer = await this._rtcPC.createOffer({
                offerToReceiveAudio: true,
                offerToReceiveVideo: false,
            });
            await this._rtcPC.setLocalDescription(offer);

            // Wait for ICE gathering to complete (or timeout after 3s)
            await this._rtcWaitForICE(3000);

            this._wsSend({
                type: 'webrtc_offer',
                sdp: this._rtcPC.localDescription.sdp,
            });
            console.log('[RTC] Offer sent to SFU');
        } catch (err) {
            console.error('[RTC] Offer creation failed:', err);
        }
    };

    /* ────────────────────────────────────────────────────────────────
       WAIT FOR ICE GATHERING
       ──────────────────────────────────────────────────────────────── */
    App.prototype._rtcWaitForICE = function (timeoutMs) {
        return new Promise(resolve => {
            if (!this._rtcPC) { resolve(); return; }
            if (this._rtcPC.iceGatheringState === 'complete') { resolve(); return; }

            const timer = setTimeout(resolve, timeoutMs);
            this._rtcPC.onicegatheringstatechange = () => {
                if (this._rtcPC && this._rtcPC.iceGatheringState === 'complete') {
                    clearTimeout(timer);
                    resolve();
                }
            };
        });
    };

    /* ════════════════════════════════════════════════════════════════
       HANDLE SDP ANSWER FROM SFU
       ════════════════════════════════════════════════════════════════ */
    App.prototype._rtcOnAnswer = async function (msg) {
        if (!this._rtcPC) return;
        const sdp = msg.sdp || '';
        if (!sdp) return;

        try {
            await this._rtcPC.setRemoteDescription(
                new RTCSessionDescription({ type: 'answer', sdp: sdp })
            );
            console.log('[RTC] Answer applied');
        } catch (err) {
            console.error('[RTC] Failed to apply answer:', err);
        }
    };

    /* ════════════════════════════════════════════════════════════════
       HANDLE RENEGOTIATION — SFU sends new offer when tracks change
       (e.g. a new peer joins and starts sending audio)
       ════════════════════════════════════════════════════════════════ */
    App.prototype._rtcOnRenegotiate = async function (msg) {
        if (!this._rtcPC) return;
        const sdp = msg.sdp || '';
        if (!sdp) return;

        try {
            await this._rtcPC.setRemoteDescription(
                new RTCSessionDescription({ type: 'offer', sdp: sdp })
            );

            const answer = await this._rtcPC.createAnswer();
            await this._rtcPC.setLocalDescription(answer);

            // Wait for ICE gathering
            await this._rtcWaitForICE(3000);

            this._wsSend({
                type: 'webrtc_renegotiate_answer',
                sdp: this._rtcPC.localDescription.sdp,
            });
            console.log('[RTC] Renegotiation answer sent');
        } catch (err) {
            console.error('[RTC] Renegotiation failed:', err);
        }
    };

    /* ════════════════════════════════════════════════════════════════
       PLAY REMOTE AUDIO — create <audio> element for each stream
       ════════════════════════════════════════════════════════════════ */
    App.prototype._rtcPlayRemoteAudio = function (stream) {
        const audio = document.createElement('audio');
        audio.autoplay = true;
        audio.volume = 1.0;
        audio.muted = !!this._rtcDeafened;

        // Some browsers require the element to be in the DOM
        audio.style.display = 'none';
        document.body.appendChild(audio);

        audio.srcObject = stream;

        // Store reference for cleanup and deafen toggle
        if (!this._rtcRemoteAudios) this._rtcRemoteAudios = [];
        this._rtcRemoteAudios.push(audio);

        // Handle track ending
        stream.onremovetrack = () => {
            const idx = this._rtcRemoteAudios.indexOf(audio);
            if (idx !== -1) this._rtcRemoteAudios.splice(idx, 1);
            audio.srcObject = null;
            audio.remove();
        };

        // Force play (browser autoplay policy)
        audio.play().catch(e => {
            console.warn('[RTC] Audio autoplay blocked:', e.message);
        });

        console.log('[RTC] Playing remote audio stream');
    };

    /* ════════════════════════════════════════════════════════════════
       MIC MUTE / UNMUTE
       ════════════════════════════════════════════════════════════════ */
    App.prototype._rtcSetMicEnabled = function (enabled) {
        this._rtcMicMuted = !enabled;

        if (this._rtcLocalStream) {
            this._rtcLocalStream.getAudioTracks().forEach(track => {
                track.enabled = enabled;
            });
        }
        console.log('[RTC] Mic', enabled ? 'UNMUTED' : 'MUTED');
    };

    /* ════════════════════════════════════════════════════════════════
       DEAFEN / UNDEAFEN — mute/unmute all remote audio playback
       ════════════════════════════════════════════════════════════════ */
    App.prototype._rtcSetDeafened = function (deafened) {
        this._rtcDeafened = deafened;

        if (this._rtcRemoteAudios) {
            this._rtcRemoteAudios.forEach(audio => {
                audio.muted = deafened;
            });
        }

        // Deafen also mutes mic
        if (deafened) {
            this._rtcSetMicEnabled(false);
        }

        console.log('[RTC]', deafened ? 'DEAFENED' : 'UNDEAFENED');
    };

    /* ════════════════════════════════════════════════════════════════
       SWITCH MIC — hot-swap to a different audio input device
       ════════════════════════════════════════════════════════════════ */
    App.prototype._rtcSwitchMic = async function (deviceId) {
        if (!this._rtcPC) return;

        try {
            // Get new stream from the requested device
            const wasMuted = this._rtcMicMuted;
            await this._rtcGetMic(deviceId);

            const newTrack = this._rtcLocalStream.getAudioTracks()[0];
            if (!newTrack) return;

            // Preserve mute state
            newTrack.enabled = !wasMuted;

            // Replace the track on the existing sender (no renegotiation needed)
            if (this._rtcMicSender) {
                await this._rtcMicSender.replaceTrack(newTrack);
                console.log('[RTC] Mic switched to device:', deviceId);
            }
        } catch (err) {
            console.error('[RTC] Mic switch failed:', err);
        }
    };

    /* ════════════════════════════════════════════════════════════════
       PER-USER VOLUME — via GainNode (future: requires track→UID map)
       For now, controls master remote volume uniformly.
       ════════════════════════════════════════════════════════════════ */
    App.prototype._rtcSetUserVolume = function (uid, vol) {
        // Once the SFU labels tracks with UIDs, this will set per-user gain.
        // For now, set all remote audios to the same volume.
        const clampedVol = Math.max(0.0, Math.min(2.0, vol));
        if (this._rtcRemoteAudios) {
            this._rtcRemoteAudios.forEach(audio => {
                audio.volume = Math.min(1.0, clampedVol);
                // Values > 1.0 would need Web Audio GainNode — implement later
            });
        }
    };

    /* ════════════════════════════════════════════════════════════════
       SPEAKING DETECTION — AnalyserNode on local mic
       Broadcasts "I'm speaking" to the UI's glow ring
       ════════════════════════════════════════════════════════════════ */
    App.prototype._rtcStartSpeakingDetection = function () {
        if (this._rtcSpeakingInterval) {
            clearInterval(this._rtcSpeakingInterval);
        }

        try {
            if (!this._rtcAudioCtx) {
                this._rtcAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
            }

            const source = this._rtcAudioCtx.createMediaStreamSource(this._rtcLocalStream);
            const analyser = this._rtcAudioCtx.createAnalyser();
            analyser.fftSize = 512;
            source.connect(analyser);
            // Do NOT connect analyser to destination — we don't want local audio feedback

            const dataArray = new Uint8Array(analyser.frequencyBinCount);
            const THRESHOLD = 30;   // 0-255 scale, ~12% loudness

            this._rtcSpeakingInterval = setInterval(() => {
                if (this._rtcMicMuted) return;

                analyser.getByteFrequencyData(dataArray);

                // Calculate average volume
                let sum = 0;
                for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
                const avg = sum / dataArray.length;

                if (avg > THRESHOLD) {
                    // Tell the UI this user is speaking
                    if (typeof eel !== 'undefined') {
                        // Host: set speaking directly
                        this.setUserSpeaking(this.config.uid);
                    }
                    // Client: could send speaking indicator over WS if desired
                }
            }, 100);  // check 10× per second

        } catch (err) {
            console.warn('[RTC] Speaking detection unavailable:', err.message);
        }
    };

    /* ════════════════════════════════════════════════════════════════
       ENUMERATE AUDIO DEVICES — replaces py_get_audio_devices
       ════════════════════════════════════════════════════════════════ */
    App.prototype._rtcGetAudioDevices = async function () {
        const result = { inputs: [], outputs: [] };
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            devices.forEach(d => {
                if (d.kind === 'audioinput') {
                    result.inputs.push({
                        deviceId: d.deviceId,
                        label: d.label || `Microphone ${result.inputs.length + 1}`,
                    });
                } else if (d.kind === 'audiooutput') {
                    result.outputs.push({
                        deviceId: d.deviceId,
                        label: d.label || `Speaker ${result.outputs.length + 1}`,
                    });
                }
            });
        } catch (err) {
            console.warn('[RTC] Device enumeration failed:', err.message);
        }
        return result;
    };

    /* ════════════════════════════════════════════════════════════════
       SWITCH SPEAKER — setSinkId on all remote <audio> elements
       (Chrome/Edge only — Firefox doesn't support setSinkId yet)
       ════════════════════════════════════════════════════════════════ */
    App.prototype._rtcSwitchSpeaker = async function (deviceId) {
        if (!this._rtcRemoteAudios) return;

        for (const audio of this._rtcRemoteAudios) {
            if (typeof audio.setSinkId === 'function') {
                try {
                    await audio.setSinkId(deviceId);
                } catch (err) {
                    console.warn('[RTC] setSinkId failed:', err.message);
                }
            }
        }
        console.log('[RTC] Speaker switched to device:', deviceId);
    };
}
