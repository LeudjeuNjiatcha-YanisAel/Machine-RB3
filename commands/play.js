const yts = require('yt-search');
const downloadAudio = require('../lib/downloadAudio');
require('dotenv').config();

// =======================
// AUDIO QUALITY
// =======================
function getAudioQuality(arg) {
    switch (arg) {
        case '64':
        case 'low':
            return { bitrate: '64k', label: '64 kbps' };
        case '192':
        case 'high':
            return { bitrate: '192k', label: '192 kbps' };
        case '320':
        case 'max':
            return { bitrate: '320k', label: '320 kbps' };
        case '128':
        case 'medium':
        default:
            return { bitrate: '128k', label: '128 kbps' };
    }
}

// =======================
// PLAY COMMAND
// =======================
async function playCommand(sock, chatId, message) {
    try {
        const text =
            message.message?.conversation ||
            message.message?.extendedTextMessage?.text ||
            '';

        const args = text.trim().split(/\s+/).slice(1);
        if (!args.length) {
            return sock.sendMessage(chatId, {
                text: '🎵 Utilisation : *music titre [low|medium|high|max]*'
            }, { quoted: message });
        }

        const lastArg = args[args.length - 1].toLowerCase();
        const quality = getAudioQuality(lastArg);

        const query = ['low','medium','high','max','64','128','192','320'].includes(lastArg)
            ? args.slice(0, -1).join(' ')
            : args.join(' ');
        if (!query) {
            return sock.sendMessage(chatId, {
                text: '🎵 Indique le titre de la musique à rechercher.'
            }, { quoted: message });
        }

        const search = await yts(query);
        if (!search.videos?.length) {
            return sock.sendMessage(chatId, {
                text: '❌ Aucune musique trouvée.'
            }, { quoted: message });
        }

        const video = search.videos[0];

        await sock.sendMessage(chatId, {
            image: { url: video.thumbnail },
            caption: `🎧 *${video.title}*\n📀 Qualité : *${quality.label}*\n⏳ *Téléchargement...*`
        }, { quoted: message });

        let audioBuffer;
        try {
            audioBuffer = await downloadAudio(video.url, quality.bitrate);
        } catch (error) {
            console.error('[music] yt-dlp failed:', error);
            return sock.sendMessage(chatId, {
                text: '❌ Erreur lors du téléchargement. Réessaie avec un autre titre.'
            }, { quoted: message });
        }

        await sock.sendMessage(chatId, {
            audio: audioBuffer,
            mimetype: 'audio/mpeg',
            fileName: `${video.title}.mp3`
        }, { quoted: message });

    } catch (err) {
        console.error('❌ playCommand error:', err);
        await sock.sendMessage(chatId, {
            text: '⚠️ Erreur système.'
        }, { quoted: message });
    }
}

module.exports = playCommand;