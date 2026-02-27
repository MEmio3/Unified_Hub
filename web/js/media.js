/* ═══════════════════════════════════════════════════════════════════
   MEDIA MODULE — Mic, deafen, streaming, screen share, fullscreen

   UPDATED: Mic and deafen now toggle the WebRTC audio track directly
   in the browser — zero round-trip to Python for mute/unmute.
═══════════════════════════════════════════════════════════════════ */

'use strict';

import { escHtml, playTone } from './utils.js';

export function mediaMixin(App) {

    App.prototype._renderStreamPreviews = function () {
        const box = this.streamModal.querySelector('.modal-box');

        // Always destroy old picker so captures are fresh every open
        const oldWrap = box.querySelector('#streamPickerWrap');
        const oldLabel = box.querySelector('#streamPickerLabel');
        if (oldWrap) oldWrap.remove();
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
        else { box.appendChild(label); box.appendChild(grid); }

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
                card.innerHTML += `<div style="padding:5px 7px;font-size:0.58rem;font-family:var(--font-display);color:var(--text-secondary);letter-spacing:0.06em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escHtml(src.name)}">${escHtml(src.name)}</div>`;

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
    };

    App.prototype._bindMediaEvents = function () {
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

        // ── MIC TOGGLE (browser-native WebRTC — instant, no Python round-trip) ──
        this.micBtn.addEventListener('click', (e) => {
            if (e.target.id === 'micBtnCaret') return;

            // Toggle local state
            const isMuted = !this._rtcMicMuted;
            this._rtcMicMuted = isMuted;

            // Control the WebRTC audio track directly
            if (typeof this._rtcSetMicEnabled === 'function') {
                this._rtcSetMicEnabled(!isMuted);
            }

            // Update UI immediately
            this.micBtn.classList.toggle('muted', isMuted);
            this.micBtn.querySelector('.icon-mic').classList.toggle('hidden', isMuted);
            this.micBtn.querySelector('.icon-mic-off').classList.toggle('hidden', !isMuted);
            this.showToast('room', isMuted ? 'MIC MUTED' : 'MIC LIVE');
            playTone(isMuted ? 'mute' : 'unmute');

            // Also inform Python for state bookkeeping
            eel.py_toggle_mic()();
        });

        // ── DEAFEN TOGGLE (browser-native — mutes all remote <audio> elements) ──
        this.deafenBtn.addEventListener('click', (e) => {
            if (e.target.id === 'deafenBtnCaret') return;

            // Toggle local state
            const isDeaf = !this._rtcDeafened;
            this._rtcDeafened = isDeaf;

            // Control all remote audio elements directly
            if (typeof this._rtcSetDeafened === 'function') {
                this._rtcSetDeafened(isDeaf);
            }

            // Update UI immediately
            this.deafenBtn.classList.toggle('deafened', isDeaf);
            this.deafenBtn.querySelector('.icon-deaf').classList.toggle('hidden', isDeaf);
            this.deafenBtn.querySelector('.icon-deaf-off').classList.toggle('hidden', !isDeaf);
            if (isDeaf) {
                this.micBtn.classList.add('muted');
                this.micBtn.querySelector('.icon-mic').classList.add('hidden');
                this.micBtn.querySelector('.icon-mic-off').classList.remove('hidden');
            }
            this.showToast('room', isDeaf ? 'DEAFENED' : 'UNDEAFENED');
            playTone(isDeaf ? 'deafen' : 'undeafen');

            // Also inform Python for state bookkeeping
            eel.py_toggle_deafen()();
        });

        // ── STREAMING MODAL ──
        this.liveBtn.addEventListener('click', () => {
            if (this.liveBtn.classList.contains('live')) {
                eel.py_toggle_stream("720p", "30", "monitor:1")((started) => {
                    this.liveBtn.classList.remove('live');
                    this.showToast('room', 'SCREEN SHARE ENDED');
                });
            } else {
                if (this.streamModal) this.streamModal.classList.remove('hidden');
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
    };
}
