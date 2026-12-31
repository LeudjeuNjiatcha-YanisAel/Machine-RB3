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
        const scope = root || document;
        const items = Array.from(scope.querySelectorAll('.reveal, .feature, .stat, .user-card, .console-wrapper, .actions .btn, .code-box:not(:empty), .section-title, .hero, .footer'));
        if (!items.length) return;
        const io = ensureObserver();
        items.forEach((el, i) => {
            if (el.dataset.motionBound === '1') return;
            el.dataset.motionBound = '1';
            if (!el.classList.contains('motion-ready')) {
                el.classList.add('motion-ready');
                const delay = Math.min((i % 8) * 0.06, 0.35);
                el.style.setProperty('--reveal-delay', delay + 's');
            }
            if (io) io.observe(el); else el.classList.add('in-view');
        });
    }

    /* ---------- Motion: subtle parallax for hero ---------- */
    function initParallax() {
        const hero = document.querySelector('.hero');
        if (!hero) return;
        let ticking = false;
        window.addEventListener('pointermove', (e) => {
            if (ticking) return;
            ticking = true;
            requestAnimationFrame(() => {
                const r = hero.getBoundingClientRect();
                const x = ((e.clientX - r.left) / r.width - 0.5) * 10;
                const y = ((e.clientY - r.top) / r.height - 0.5) * 10;
                hero.style.setProperty('--mx', x.toFixed(2) + 'px');
                hero.style.setProperty('--my', y.toFixed(2) + 'px');
                ticking = false;
            });
        }, { passive: true });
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

    /* ---------- Motion: background particles (blue, subtle) ---------- */
    function initBgFx(){
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        if (document.getElementById('bgfx')) return;
        const c = document.createElement('canvas');
        c.id = 'bgfx';
        document.body.appendChild(c);
        const ctx = c.getContext('2d');
        if (!ctx) return;
        let w=0,h=0,dpr=Math.min(window.devicePixelRatio||1,2), particles=[], raf=0;
        function resize(){
            w = window.innerWidth; h = window.innerHeight;
            c.width = Math.floor(w*dpr); c.height = Math.floor(h*dpr);
            c.style.width = w+'px'; c.style.height = h+'px';
            ctx.setTransform(dpr,0,0,dpr,0,0);
        }
        function makeParticles(){
            const count = Math.max(24, Math.min(56, Math.floor((w*h)/28000)));
            particles = Array.from({length:count}, () => ({
                x: Math.random()*w,
                y: Math.random()*h,
                r: Math.random()*2.2 + 0.6,
                vx: (Math.random()-.5)*0.25,
                vy: (Math.random()-.5)*0.25,
                a: Math.random()*0.35 + 0.12
            }));
        }
        function draw(){
            ctx.clearRect(0,0,w,h);
            for (const p of particles){
                p.x += p.vx; p.y += p.vy;
                if (p.x < -10) p.x = w+10; if (p.x > w+10) p.x = -10;
                if (p.y < -10) p.y = h+10; if (p.y > h+10) p.y = -10;
                ctx.beginPath();
                ctx.arc(p.x,p.y,p.r,0,Math.PI*2);
                ctx.fillStyle = `rgba(96,165,250,${p.a})`;
                ctx.fill();
            }
            // subtle connecting lines
            for (let i=0;i<particles.length;i++){
                for (let j=i+1;j<particles.length;j++){
                    const a=particles[i], b=particles[j];
                    const dx=a.x-b.x, dy=a.y-b.y, dist=Math.sqrt(dx*dx+dy*dy);
                    if (dist < 120){
                        ctx.strokeStyle = `rgba(59,130,246,${(1-dist/120)*0.10})`;
                        ctx.lineWidth = 1;
                        ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.stroke();
                    }
                }
            }
            raf = requestAnimationFrame(draw);
        }
        resize(); makeParticles(); draw();
        window.addEventListener('resize', () => { resize(); makeParticles(); }, {passive:true});
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) { cancelAnimationFrame(raf); }
            else { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); }
        });
    }

    function observeMutations(){
        if (!('MutationObserver' in window)) return;
        const mo = new MutationObserver((mutations) => {
            for (const m of mutations){
                for (const node of m.addedNodes){
                    if (node && node.nodeType === 1) { initReveal(node); observeCounts(node); icons(); }
                }
            }
        });
        mo.observe(document.body, { childList:true, subtree:true });
    }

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
        icons();
        initBgFx();
        initReveal();
        initParallax();
        observeCounts();
        observeMutations();
        if ($('[data-status]')) MB.watchStatus();
    });
})();
