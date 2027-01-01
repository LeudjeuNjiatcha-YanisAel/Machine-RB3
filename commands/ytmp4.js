const { sendYouTubeVideo, explainError } = require('../lib/downloadVideo');

async function ytmp4(sock, chatId, message) {
    const say = text => sock.sendMessage(chatId, { text }, { quoted: message });
    try {
        const text = message.message?.conversation || message.message?.extendedTextMessage?.text || '';
        const [url, quality = '720'] = text.trim().split(/\s+/).slice(1);
        if (!url) return await say('🎬 Utilisation : *ytmp4 <lien> [240|360|480|720|1080]*');

        await say('⬇️ Téléchargement en cours...');
        await sendYouTubeVideo(sock, chatId, message, url, quality.replace(/p$/i, ''));
    } catch (error) {
        console.error('[ytmp4]', error?.message || error);
        await say('❌ Échec du téléchargement : ' + explainError(error));
    }
}

module.exports = ytmp4;
