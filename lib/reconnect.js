/**
 * Reconnexion des sessions WhatsApp : nouvelles tentatives tant que la session
 * existe, et surveillance des sockets restés fermés (« le bot s'endort »).
 */
function createReconnector({ start, sessionExists, baseMs = 4000, maxMs = 60000, checkMs = 60000, downMs = 150000, log = console.log }) {
    const sockets = new Map();
    const timers = new Map();
    const essais = new Map();
    const fermeDepuis = new Map();

    function annuler(number) {
        clearTimeout(timers.get(number));
        timers.delete(number);
    }

    function schedule(number) {
        if (timers.has(number) || !sessionExists(number)) return;
        const n = essais.get(number) || 0;
        const attente = Math.min(baseMs * 2 ** n, maxMs);
        essais.set(number, n + 1);
        log(`🔄 Nouvelle tentative pour ${number} dans ${Math.round(attente / 1000)}s`);
        timers.set(number, setTimeout(async () => {
            timers.delete(number);
            if (!sessionExists(number)) return;
            try { await start(number); } catch (error) {
                log(`⚠️ Reconnexion échouée: ${error.message}`);
                schedule(number);
            }
        }, attente));
    }

    function register(number, sock) {
        const ancien = sockets.get(number);
        sockets.set(number, sock);
        annuler(number);
        fermeDepuis.delete(number);
        if (ancien) { try { ancien.end(); } catch {} }
        sock.ev.on('connection.update', ({ connection }) => {
            if (connection === 'open' && sockets.get(number) === sock) essais.delete(number);
        });
    }

    function forget(number) {
        annuler(number);
        sockets.delete(number);
        essais.delete(number);
        fermeDepuis.delete(number);
    }

    function check(now = Date.now()) {
        for (const [number, sock] of sockets) {
            if (sock.ws?.isOpen) { fermeDepuis.delete(number); continue; }
            if (!fermeDepuis.has(number)) { fermeDepuis.set(number, now); continue; }
            if (now - fermeDepuis.get(number) >= downMs) {
                log(`⚠️ ${number} hors ligne depuis trop longtemps, relance`);
                fermeDepuis.set(number, now);
                schedule(number);
            }
        }
    }

    setInterval(check, checkMs).unref();

    return { register, schedule, forget, check, isCurrent: (number, sock) => sockets.get(number) === sock };
}

module.exports = { createReconnector };
