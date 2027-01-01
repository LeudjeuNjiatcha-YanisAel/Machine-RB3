const { searchYouTube } = require('../lib/youtubeSearch');
const { sendYouTubeVideo, explainError, QUALITIES } = require('../lib/downloadVideo');

async function videoCommand(sock, chatId, message) {
    const say = text => sock.sendMessage(chatId, { text }, { quoted: message });
    try {
        const text = message.message?.conversation || message.message?.extendedTextMessage?.text || '';
        const words = text.trim().split(/\s+/).slice(1);

        // qualité facultative en dernier mot : *video faded 360
        let quality = '480';
        if (words.length > 1 && QUALITIES.includes(words.at(-1).replace(/p$/i, ''))) {
            quality = words.pop().replace(/p$/i, '');
        }
        const query = words.join(' ');
        if (!query) return await say('🎬 Quelle vidéo télécharger ?\nEx: *video Alan Walker Faded*');

        let url = query;
        let title = query;
        if (!/^https?:\/\//i.test(query)) {
            const { videos } = await searchYouTube(query);
            if (!videos?.length) return await say('❌ Aucune vidéo trouvée.');
            ({ url, title } = videos[0]);
        }

        await say(`🎬 *${title}*\n⬇️ Téléchargement en cours...`);
        await sendYouTubeVideo(sock, chatId, message, url, quality);
    } catch (error) {
        console.error('[VIDEO]', error?.message || error);
        await say('❌ Échec du téléchargement : ' + explainError(error));
    }
}

module.exports = videoCommand;
