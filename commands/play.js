const { searchYouTube, formatSearchError } = require('../lib/youtubeSearch');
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

function safeAudioFileName(title) {
    return String(title || 'music')
        .replace(/[^\p{L}\p{N} ._-]/gu, '')
        .trim()
        .slice(0, 80) + '.mp3';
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

        let search;
        try {
            search = await searchYouTube(query);
        } catch (error) {
            console.error('[music] search failed:', error.message);
            return sock.sendMessage(chatId, {
                text: formatSearchError(error)
            }, { quoted: message });
        }

        if (!search.videos?.length) {
            return sock.sendMessage(chatId, {
                text: '❌ Aucune musique trouvée.'
            }, { quoted: message });
        }

        const video = search.videos[0];
        const caption = `🎧 *${video.title}*\n📀 Qualité : *${quality.label}*\n⏳ *Téléchargement...*`;

        try {
            if (video.thumbnail) {
                await sock.sendMessage(chatId, {
                    image: { url: video.thumbnail },
                    caption
                }, { quoted: message });
            } else {
                await sock.sendMessage(chatId, { text: caption }, { quoted: message });
            }
        } catch (thumbError) {
            console.warn('[music] thumbnail message failed:', thumbError.message);
            await sock.sendMessage(chatId, { text: caption }, { quoted: message });
        }

        let audioBuffer;
        try {
            audioBuffer = await downloadAudio(video.url, quality.bitrate);
        } catch (error) {
            console.error('[music] download failed:', error.message);
            return sock.sendMessage(chatId, {
                text: `❌ Échec du téléchargement audio : ${error.message || 'Réessaie avec un autre titre ou plus tard.'}`
            }, { quoted: message });
        }

        await sock.sendMessage(chatId, {
            audio: audioBuffer,
            mimetype: 'audio/mpeg',
            fileName: safeAudioFileName(video.title)
        }, { quoted: message });

    } catch (err) {
        console.error('❌ playCommand error:', err);
        await sock.sendMessage(chatId, {
            text: '⚠️ Erreur système.'
        }, { quoted: message });
    }
}

module.exports = playCommand;
