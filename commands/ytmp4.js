require('dns').setDefaultResultOrder('ipv4first');

const { spawn } = require('child_process');
const { resolveYtDlp } = require('../lib/ytDlp');
const fs = require('fs');
const path = require('path');
const os = require('os');

function formatDuration(seconds) {
    if (!seconds || Number.isNaN(Number(seconds))) return '0:00';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
}

// =======================
// GET VIDEO INFO VIA YT-DLP
// =======================
function getVideoInfo(url) {
    return new Promise((resolve, reject) => {
        const { cmd, prefix } = resolveYtDlp();
        const yt = spawn(cmd, [...prefix, '--dump-json', '--no-playlist', '--no-warnings', url]);
        yt.on('error', reject);

        let data = '';
        let errOut = '';
        yt.stdout.on('data', d => data += d.toString());
        yt.stderr.on('data', d => {
            const t = d.toString();
            errOut += t;
            console.log('[yt-dlp]', t);
        });

        yt.on('close', code => {
            if (code !== 0) return reject(new Error(errOut.slice(-200) || 'yt-dlp info failed'));
            try {
                resolve(JSON.parse(data));
            } catch {
                reject(new Error('Invalid JSON from yt-dlp'));
            }
        });
    });
}

// =======================
// YTMP4 COMMAND
// =======================
async function ytmp4(sock, chatId, message) {
    try {
        const text =
            message.message?.conversation ||
            message.message?.extendedTextMessage?.text ||
            '';

        const args = text.split(' ').slice(1);
        if (!args.length) {
            return sock.sendMessage(chatId, {
                text: '🎬 Utilisation : *ytmp4 <lien> [240|360|480|720|1080]*'
            }, { quoted: message });
        }

        const url = args[0];
        const quality = args[1] || '720';

        if (!url.includes('youtube.com') && !url.includes('youtu.be')) {
            return sock.sendMessage(chatId, {
                text: '❌ Lien YouTube invalide.'
            }, { quoted: message });
        }

        // 🔥 INFO FIABLE
        const info = await getVideoInfo(url);

        await sock.sendMessage(chatId, {
            image: { url: info.thumbnail },
            caption:
                `🎬 *${info.title}*\n` +
                `⏱ Durée : *${formatDuration(info.duration)}*\n` +
                `📀 Qualité : *${quality}p*\n` +
                `⬇️ Téléchargement...`
        }, { quoted: message });

        const output = path.join(os.tmpdir(), `video-${Date.now()}.mp4`);

        // Format: prefer mp4 video+audio merged; fallback to best mp4/best
        const format = `bv*[ext=mp4][height<=${quality}]+ba[ext=m4a]/b[ext=mp4][height<=${quality}]/bv*[height<=${quality}]+ba/b[height<=${quality}]/best`;
        const { cmd, prefix } = resolveYtDlp();
        const yt = spawn(cmd, [
            ...prefix,
            '-f', format,
            '--merge-output-format', 'mp4',
            '--no-playlist',
            '--no-warnings',
            '-o', output,
            url
        ]);

        let ytErr = '';
        yt.on('error', e => { ytErr += e.message; }); // évite un crash du bot
        yt.stderr.on('data', d => {
            const t = d.toString();
            ytErr += t;
            console.log('[yt-dlp]', t);
        });

        yt.on('close', async (code) => {
            try {
                if (code !== 0 || !fs.existsSync(output)) {
                    console.error('[ytmp4] yt-dlp failed:', ytErr.slice(-400));
                    return await sock.sendMessage(chatId, {
                        text: '❌ Erreur lors du téléchargement de la vidéo. (Essaie une qualité plus basse comme 360/480)'
                    }, { quoted: message });
                }

                const buffer = fs.readFileSync(output);

                await sock.sendMessage(chatId, {
                    video: buffer,
                    mimetype: 'video/mp4',
                    fileName: `${(info.title || 'video')}.mp4`
                }, { quoted: message });

                fs.unlink(output, () => {});
            } catch (e) {
                console.error('[ytmp4] send error:', e);
                try { await sock.sendMessage(chatId, { text: '❌ Erreur lors de l’envoi de la vidéo.' }, { quoted: message }); } catch {}
            }
        });

    } catch (err) {
        console.error('❌ ytmp4 error:', err);
        await sock.sendMessage(chatId, {
            text: '⚠️ Impossible de traiter cette vidéo.'
        }, { quoted: message });
    }
}

module.exports = ytmp4;