/* ============================================================
   MACHINE VB3 — Comportements partagés
   Statut du bot + logs + icônes, unifié sur toutes les pages
   ============================================================ */
(function () {
    'use strict';

    const $ = (sel, root) => (root || document).querySelector(sel);

    function escapeHtml(value) {
        return String(value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function icons() {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
            try { window.lucide.createIcons(); } catch (e) {}
        }
    }

    function applyStatus(data) {
        const online = !!data.connected;
        const label = online ? 'Connecté' : 'Hors ligne';

        document.querySelectorAll('[data-status]').forEach((el) => {
            el.className = 'status-badge ' + (online ? 'online' : 'offline');
        });

        document.querySelectorAll('[data-status-text]').forEach((el) => {
            el.textContent = label;
        });

        document.querySelectorAll('[data-users]').forEach((el) => {
            el.textContent = typeof data.users === 'number' ? data.users : 0;
        });

        document.querySelectorAll('[data-max]').forEach((el) => {
            el.textContent = typeof data.max === 'number' ? data.max : 4;
        });

        return data;
    }

    async function status() {
        try {
            const res = await fetch('/status', { cache: 'no-store' });
            const data = await res.json();
            MB.data = applyStatus(data);
            document.dispatchEvent(new CustomEvent('mb:status', { detail: data }));
        } catch (e) {}
        return MB.data;
    }

    function renderLogs(box, logs) {
        if (!box) return;

        if (!Array.isArray(logs) || logs.length === 0) {
            if (box.dataset.empty !== '1') {
                box.dataset.empty = '1';
                box.innerHTML = '<div class="log-empty">En attente d\'activité…</div>';
            }
            return;
        }

        const html = logs
            .map((l) => {
                const time = l && l.time != null ? l.time : '';
                const msg = l && l.msg != null ? l.msg : '';
                return '<div class="log"><span class="log-time">[' +
                    escapeHtml(time) + ']</span> ' + escapeHtml(msg) + '</div>';
            })
            .join('');

        if (box.dataset.hash === html) return;

        box.dataset.hash = html;
        box.dataset.empty = '0';
        box.innerHTML = html;
        box.scrollTop = box.scrollHeight;
    }

    async function pullLogs(url, box) {
        try {
            const res = await fetch(url, { cache: 'no-store' });
            const data = await res.json();
            renderLogs(box, data);
            document.dispatchEvent(new CustomEvent('mb:logs', { detail: { url, logs: data } }));
        } catch (e) {}
    }

    const MB = {
        data: null,
        icons,
        status,
        escapeHtml,

        /* Notification furtive (remplace les alert()) */
        toast(message, type, duration) {
            let stack = $('.toast-stack');
            if (!stack) {
                stack = document.createElement('div');
                stack.className = 'toast-stack';
                document.body.appendChild(stack);
            }

            const el = document.createElement('div');
            el.className = 'toast ' + (type || 'info');
            el.textContent = message;
            stack.appendChild(el);

            setTimeout(() => {
                el.classList.add('out');
                setTimeout(() => el.remove(), 320);
            }, duration || 3500);

            return el;
        },

        /* Interroge /status immédiatement puis toutes les `ms` ms */
        watchStatus(ms) {
            ms = ms || 3000;
            status();
            return setInterval(status, ms);
        },

        /* Affiche les logs de `url` dans l'élément `target` */
        watchLogs(url, target, ms) {
            const box = typeof target === 'string' ? document.getElementById(target) : target;
            if (!box) return null;
            ms = ms || 2000;
            pullLogs(url, box);
            return setInterval(() => pullLogs(url, box), ms);
        }
    };

    window.MB = MB;

    document.addEventListener('DOMContentLoaded', () => {
        icons();
        if ($('[data-status]')) MB.watchStatus();
    });
})();
