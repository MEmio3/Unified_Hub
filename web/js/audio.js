/* ═══════════════════════════════════════════════════════════════════
   AUDIO MODULE — Discord-style audio device picker menus
═══════════════════════════════════════════════════════════════════ */

'use strict';

export function audioMixin(App) {

    // --- AUDIO CONTEXT MENUS (DISCORD STYLE) ---
    App.prototype._showAudioMenu = async function (type, e, anchorBtn) {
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
                item.textContent = d.label || `Device ${d.deviceId.slice(0, 5)}...`;

                item.onclick = () => {
                    this.showToast('room', `SELECTED: ${item.textContent}`);
                    targetMenu.classList.add('hidden');
                    // Hot-swap the device via WebRTC
                    if (type === 'mic' && typeof this._rtcSwitchMic === 'function') {
                        this._rtcSwitchMic(d.deviceId);
                    } else if (type === 'speaker' && typeof this._rtcSwitchSpeaker === 'function') {
                        this._rtcSwitchSpeaker(d.deviceId);
                    }
                    // Automatically unmute/undeafen!
                    if (type === 'mic' && this.micBtn.classList.contains('muted')) this.micBtn.click();
                    if (type === 'speaker' && this.deafenBtn.classList.contains('deafened')) this.deafenBtn.click();
                };
                targetContainer.appendChild(item);
            });

            if (!found) targetContainer.innerHTML = '<div class="context-item" style="color:var(--text-muted);">No Devices Found</div>';

            targetMenu.classList.remove('hidden');

            const rect = anchorBtn.getBoundingClientRect();
            let topPos = rect.top - targetMenu.offsetHeight - 10;
            if (topPos < 0) topPos = rect.bottom + 10;

            let leftPos = rect.left;
            if (leftPos + 260 > window.innerWidth) leftPos = window.innerWidth - 270;

            targetMenu.style.left = leftPos + 'px';
            targetMenu.style.top = topPos + 'px';

        } catch (err) {
            this.showToast('room', 'MIC PERMISSION DENIED', true);
        }
    };

    App.prototype._bindAudioEvents = function () {
        // Media Dropdowns
        document.getElementById('micBtnCaret').addEventListener('click', (e) => this._showAudioMenu('mic', e, this.micBtn));
        this.micBtn.addEventListener('contextmenu', (e) => this._showAudioMenu('mic', e, this.micBtn));
        document.getElementById('deafenBtnCaret').addEventListener('click', (e) => this._showAudioMenu('speaker', e, this.deafenBtn));
        this.deafenBtn.addEventListener('contextmenu', (e) => this._showAudioMenu('speaker', e, this.deafenBtn));
    };
}
