process.env.YTDL_NO_UPDATE = '1';
require('dns').setDefaultResultOrder('ipv4first');

const { spawn } = require('child_process');
const yts = require('yt-search');
const fs = require('fs');
const path = require('path');
const os = require('os');
require('dotenv').config();
// =======================
// COOKIES SETUP (optionnel)
// =======================
const cookiesPath = path.join(os.tmpdir(), 'yt-cookies.txt');
if (process.env.YT_COOKIES && process.env.YT_COOKIES.trim()) {
    try { fs.writeFileSync(cookiesPath, process.env.YT_COOKIES); } catch {}
}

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

        const args = text.split(' ').slice(1);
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

        const outputPath = path.join(os.tmpdir(), `music-${Date.now()}.mp3`);

        const ytArgs = [];
        // Only use cookies if the file actually exists (env-provided)
        if (fs.existsSync(cookiesPath)) {
            ytArgs.push('--cookies', cookiesPath);
        }
        ytArgs.push(
            '-f', 'bestaudio[ext=m4a]/bestaudio/best',
            '--extract-audio',
            '--audio-format', 'mp3',
            '--audio-quality', quality.bitrate,
            '--no-playlist',
            '--no-warnings',
            '-o', outputPath,
            video.url
        );

        const yt = spawn('yt-dlp', ytArgs);

        let ytErr = '';
        yt.stderr.on('data', d => {
            const t = d.toString();
            ytErr += t;
            console.log('[yt-dlp]', t);
        });

        yt.on('close', async (code) => {
            try {
                if (code !== 0 || !fs.existsSync(outputPath)) {
                    console.error('[music] yt-dlp failed:', ytErr.slice(-400));
                    return await sock.sendMessage(chatId, {
                        text: '❌ Erreur lors du téléchargement. Réessaie avec un autre titre.'
                    }, { quoted: message });
                }

                const audioBuffer = fs.readFileSync(outputPath);

                await sock.sendMessage(chatId, {
                    audio: audioBuffer,
                    mimetype: 'audio/mpeg',
                    fileName: `${video.title}.mp3`
                }, { quoted: message });

                fs.unlink(outputPath, () => {});
            } catch (e) {
                console.error('[music] send error:', e);
                try { await sock.sendMessage(chatId, { text: '❌ Erreur lors de l’envoi du fichier audio.' }, { quoted: message }); } catch {}
            }
        });

    } catch (err) {
        console.error('❌ playCommand error:', err);
        await sock.sendMessage(chatId, {
            text: '⚠️ Erreur système.'
        }, { quoted: message });
    }
}

module.exports = playCommand;