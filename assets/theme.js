/* ============================================================
   MACHINE VB3 — Comportements partagés + Motion Design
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

    /* ---------- Motion: scroll reveal ---------- */
    let _io = null;
    function ensureObserver(){
        if (_io || !('IntersectionObserver' in window)) return _io;
        _io = new IntersectionObserver((entries) => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    entry.target.classList.add('in-view');
                    _io.unobserve(entry.target);
                }
            });
        }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
        return _io;
    }

    function initReveal(root) {
        try {
            const scope = root || document;
            const items = Array.from(scope.querySelectorAll('.reveal, .feature, .stat, .user-card, .console-wrapper, .admin-card, .step, .stat-card, .info-card, .glass-card, .cta-band'));
            if (!items.length) return;
            const io = ensureObserver();
            items.forEach((el, i) => {
                if (el.dataset.motionBound === '1') return;
                el.dataset.motionBound = '1';
                const delay = Math.min((i % 6) * 0.05, 0.25);
                el.style.setProperty('--reveal-delay', delay + 's');
                el.classList.add('motion-ready');
                // If already near viewport, reveal immediately
                const r = el.getBoundingClientRect();
                const inViewNow = r.top < window.innerHeight * 0.96 && r.bottom > 0;
                if (inViewNow || !io) {
                    requestAnimationFrame(() => el.classList.add('in-view'));
                } else {
                    io.observe(el);
                }
            });
        } catch (e) {
            // Safety fallback: never leave content hidden
            document.querySelectorAll('.motion-ready:not(.in-view)').forEach(el => el.classList.add('in-view'));
        }
    }

    /* ---------- Motion: subtle parallax for hero ---------- */
    function initParallax() {
        try {
            const hero = document.querySelector('.hero, .hero-grid');
            if (!hero) return;
            if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
            if (window.matchMedia && !window.matchMedia('(pointer:fine)').matches) return;
            let ticking = false;
            hero.addEventListener('pointermove', (e) => {
                if (ticking) return;
                ticking = true;
                requestAnimationFrame(() => {
                    const r = hero.getBoundingClientRect();
                    const x = ((e.clientX - r.left) / r.width - 0.5) * 8;
                    const y = ((e.clientY - r.top) / r.height - 0.5) * 8;
                    hero.style.setProperty('--mx', x.toFixed(2) + 'px');
                    hero.style.setProperty('--my', y.toFixed(2) + 'px');
                    ticking = false;
                });
            }, { passive: true });
            hero.addEventListener('pointerleave', () => {
                hero.style.setProperty('--mx','0px');
                hero.style.setProperty('--my','0px');
            });
        } catch (e) {}
    }

    /* ---------- Motion: animated number count ---------- */
    function animateCount(el, to) {
        const from = 0;
        const dur = 800;
        const start = performance.now();
        function tick(now) {
            const p = Math.min((now - start) / dur, 1);
            const ease = 1 - Math.pow(1 - p, 3);
            el.textContent = Math.round(from + (to - from) * ease);
            if (p < 1) requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
    }

    function observeCounts(root) {
        const scope = root || document;
        const els = Array.from(scope.querySelectorAll('[data-count-to]'));
        if (!els.length) return;
        if (!('IntersectionObserver' in window)) {
            els.forEach(el => { animateCount(el, parseInt(el.getAttribute('data-count-to')||el.textContent,10)||0); });
            return;
        }
        const io = new IntersectionObserver((entries) => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    const el = entry.target;
                    if (el.dataset.counted === '1') return;
                    el.dataset.counted = '1';
                    const to = parseInt(el.getAttribute('data-count-to') || el.textContent, 10) || 0;
                    animateCount(el, to);
                    io.unobserve(el);
                }
            });
        }, { threshold: 0.5 });
        els.forEach(el => io.observe(el));
    }

    // Background FX intentionally disabled for stability/performance.

    const MB = {
        data: null,
        icons,
        status,
        escapeHtml,
        reveal: initReveal,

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

        watchStatus(ms) {
            ms = ms || 3000;
            status();
            return setInterval(status, ms);
        },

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
        try {
            icons();
            initReveal();
            initParallax();
            observeCounts();
            if ($('[data-status]')) MB.watchStatus();
            // Safety fallback: never leave content hidden
            setTimeout(() => {
                document.querySelectorAll('.motion-ready:not(.in-view)').forEach(el => el.classList.add('in-view'));
            }, 900);
        } catch (e) {
            document.querySelectorAll('.motion-ready').forEach(el => el.classList.add('in-view'));
        }
    });
})();
