const { searchYouTube, formatSearchError } = require('../lib/youtubeSearch');
const fs = require('fs');
const path = require('path');
const downloadAudio = require('../lib/downloadAudio');

const CACHE_DIR = path.join(__dirname, '../cache/music');
if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
}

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

function formatDuration(seconds) {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
}

// =======================
// PLAY COMMAND
// =======================
async function songCommand(sock, chatId, message) {
    try {
        const text =
            message.message?.conversation ||
            message.message?.extendedTextMessage?.text ||
            '';

        const args = text.trim().split(/\s+/).slice(1);
        if (!args.length) {
            return sock.sendMessage(chatId, {
                text: '🎵 Utilisation : *play titre [low|medium|high|max]*\nEx: *play believer high*'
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

        // 🔎 Recherche YouTube
        let search;
        try {
            search = await searchYouTube(query);
        } catch (error) {
            console.error('[song] search failed:', error.message);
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
        const safeBitrate = String(quality.bitrate).replace(/[^0-9a-z]/gi, '');
        const cacheFile = path.join(CACHE_DIR, `${video.videoId}-${safeBitrate}.mp3`);

        // 📩 MESSAGE DÉTAILLÉ
        const infoCaption =
            `🎵 *${video.title}*\n` +
            `⏱ Durée : *${formatDuration(video.seconds)}*\n` +
            `🎧 Qualité : *${quality.label}*\n` +
            `⬇️ Téléchargement en cours...`;
        try {
            if (video.thumbnail) {
                await sock.sendMessage(chatId, {
                    image: { url: video.thumbnail },
                    caption: infoCaption
                }, { quoted: message });
            } else {
                await sock.sendMessage(chatId, { text: infoCaption }, { quoted: message });
            }
        } catch (thumbError) {
            console.warn('[song] thumbnail message failed:', thumbError.message);
            await sock.sendMessage(chatId, { text: infoCaption }, { quoted: message });
        }

        // Cache hit
        if (fs.existsSync(cacheFile)) {
            const audio = fs.readFileSync(cacheFile);
            return sock.sendMessage(chatId, {
                audio,
                mimetype: 'audio/mpeg',
                fileName: `${video.title}.mp3`
            }, { quoted: message });
        }

        // Téléchargement
        let audio;
        try {
            audio = await downloadAudio(video.url, quality.bitrate);
        } catch (error) {
            console.error('[song] download failed:', error.message || error);
            return sock.sendMessage(chatId, {
                text: `❌ Échec du téléchargement audio : ${error.message || 'Réessaie avec un autre titre ou plus tard.'}`
            }, { quoted: message });
        }

        try { fs.writeFileSync(cacheFile, audio); } catch (e) { console.error('[song] cache write failed:', e.message); }

        await sock.sendMessage(chatId, {
            audio,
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

module.exports = songCommand;