/**
 * Mémorise les messages ENVOYÉS PAR LE BOT pour que *clear puisse les supprimer.
 * On ne se fie pas à key.fromMe : le bot tourne sur ton numéro, tes messages
 * écrits à la main seraient effacés aussi.
 */
const fs = require('fs');
const path = require('path');

const MAX_PAR_CHAT = 300;
const AGE_MAX = 48 * 60 * 60 * 1000; // au-delà, WhatsApp peut refuser « supprimer pour tous »
const DATA_DIR = path.join(__dirname, '..', 'data');

const caches = new Map();

const fichier = bot => path.join(DATA_DIR, `${bot}_botMessages.json`);

function charger(bot) {
    if (!caches.has(bot)) {
        let data = {};
        try { data = JSON.parse(fs.readFileSync(fichier(bot), 'utf-8')); } catch {}
        caches.set(bot, data);
    }
    return caches.get(bot);
}

function sauver(bot) {
    try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(fichier(bot), JSON.stringify(charger(bot)));
    } catch (error) {
        console.warn('[clear] sauvegarde impossible:', error.message);
    }
}

const recents = liste => (liste || []).filter(m => Date.now() - m.t < AGE_MAX);

function trackSentMessages(sock, bot) {
    const envoyer = sock.sendMessage.bind(sock);
    sock.sendMessage = async (jid, content, options) => {
        const sent = await envoyer(jid, content, options);
        const aIgnorer = content?.delete || content?.react || content?.edit || jid === 'status@broadcast';
        if (!aIgnorer && sent?.key?.id) {
            const data = charger(bot);
            data[jid] = [...recents(data[jid]), { key: sent.key, t: Date.now() }].slice(-MAX_PAR_CHAT);
            sauver(bot);
        }
        return sent;
    };
}

async function clearBotMessages(sock, bot, chatId, pauseMs = 300) {
    const data = charger(bot);
    const liste = recents(data[chatId]);
    const ids = new Set(liste.map(m => m.key.id));
    let supprimes = 0;
    const echecs = [];
    for (const m of liste) {
        try {
            await sock.sendMessage(chatId, { delete: m.key });
            supprimes++;
        } catch {
            echecs.push(m);
        }
        await new Promise(r => setTimeout(r, pauseMs));
    }
    // on garde les échecs et les messages envoyés pendant le nettoyage
    data[chatId] = [...echecs, ...recents(data[chatId]).filter(m => !ids.has(m.key.id))];
    if (!data[chatId].length) delete data[chatId];
    sauver(bot);
    return { supprimes, echecs: echecs.length };
}

module.exports = { trackSentMessages, clearBotMessages };
