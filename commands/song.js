process.env.YTDL_NO_UPDATE = '1';
require('dns').setDefaultResultOrder('ipv4first');

const { spawn } = require('child_process');
const yts = require('yt-search');
const fs = require('fs');
const path = require('path');
const os = require('os');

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

        const args = text.split(' ').slice(1);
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

        // 🔎 Recherche YouTube
        const search = await yts(query);
        if (!search.videos?.length) {
            return sock.sendMessage(chatId, {
                text: '❌ Aucune musique trouvée.'
            }, { quoted: message });
        }

        const video = search.videos[0];
        const safeBitrate = String(quality.bitrate).replace(/[^0-9a-z]/gi, '');
        const cacheFile = path.join(CACHE_DIR, `${video.videoId}-${safeBitrate}.mp3`);

        // 📩 MESSAGE DÉTAILLÉ
        await sock.sendMessage(chatId, {
            image: { url: video.thumbnail },
            caption:
                `🎵 *${video.title}*\n` +
                `⏱ Durée : *${formatDuration(video.seconds)}*\n` +
                `🎧 Qualité : *${quality.label}*\n` +
                `⬇️ Téléchargement en cours...`
        }, { quoted: message });

        // =======================
        // CACHE HIT
        // =======================
        if (fs.existsSync(cacheFile)) {
            const audio = fs.readFileSync(cacheFile);
            return sock.sendMessage(chatId, {
                audio,
                mimetype: 'audio/mpeg',
                fileName: `${video.title}.mp3`
            }, { quoted: message });
        }

        // =======================
        // DOWNLOAD WITH yt-dlp
        // =======================
        const tmpFile = path.join(os.tmpdir(), `yt-${Date.now()}.mp3`);

        const yt = spawn('yt-dlp', [
            '-f', 'bestaudio[ext=m4a]/bestaudio/best',
            '--extract-audio',
            '--audio-format', 'mp3',
            '--audio-quality', quality.bitrate,
            '--no-playlist',
            '--no-warnings',
            '-o', tmpFile,
            video.url
        ]);

        let ytErr = '';
        yt.stderr.on('data', d => {
            const t = d.toString();
            ytErr += t;
            console.log('[yt-dlp]', t);
        });

        yt.on('close', async (code) => {
            try {
                if (code !== 0 || !fs.existsSync(tmpFile)) {
                    console.error('[song] yt-dlp failed:', ytErr.slice(-400));
                    return await sock.sendMessage(chatId, {
                        text: '❌ Erreur lors du téléchargement. Réessaie avec un autre titre ou plus tard.'
                    }, { quoted: message });
                }

                fs.renameSync(tmpFile, cacheFile);
                const audio = fs.readFileSync(cacheFile);

                await sock.sendMessage(chatId, {
                    audio,
                    mimetype: 'audio/mpeg',
                    fileName: `${video.title}.mp3`
                }, { quoted: message });
            } catch (e) {
                console.error('[song] send error:', e);
                try {
                    await sock.sendMessage(chatId, { text: '❌ Erreur lors de l’envoi du fichier audio.' }, { quoted: message });
                } catch {}
            }
        });

    } catch (err) {
        console.error('❌ playCommand error:', err);
        await sock.sendMessage(chatId, {
            text: '⚠️ Erreur système.'
        }, { quoted: message });
    }
}

module.exports = songCommand;