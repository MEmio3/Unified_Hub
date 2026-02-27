/* ═══════════════════════════════════════════════════════════════════
   MENTIONS MODULE — @mention autocomplete for chat input
═══════════════════════════════════════════════════════════════════ */

'use strict';

import { escHtml } from './utils.js';

export function mentionsMixin(App) {

    App.prototype._mentionOnInput = function (e, inputEl) {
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
                const uid = el.dataset.uid;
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
            opt.innerHTML = `<span style="color:var(--green);font-weight:bold;">@</span><span>${escHtml(u.nick)}</span>`;
            opt.addEventListener('mouseenter', () => {
                drop.querySelectorAll('.mention-option').forEach(o => o.classList.remove('focused'));
                opt.classList.add('focused');
            });
            opt.addEventListener('click', () => {
                // Replace the @query token with the chosen nick
                const v = inputEl.value;
                const p = inputEl.selectionStart;
                const pre = v.slice(0, p);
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
        drop.style.left = rect.left + 'px';
        drop.style.width = rect.width + 'px';
        drop.style.top = (rect.top - dropH - 6) + 'px';
    };

    App.prototype._mentionClose = function () {
        const drop = document.getElementById('mentionDropdown');
        if (drop) drop.style.display = 'none';
    };
}
