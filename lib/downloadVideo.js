/**
 * Téléchargement vidéo avec yt-dlp (mêmes cookies, proxy DNS et runtime JS que la musique),
 * puis envoi sur WhatsApp. Utilisé par *video et *ytmp4.
 */
const { spawn } = require('child_process');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { startDnsProxy } = require('./dnsProxy');
const { resolveYtDlp } = require('./ytDlp');
const { findJsRuntime, resolveCookiesPath, extractVideoId } = require('./downloadAudio');

const QUALITIES = ['240', '360', '480', '720', '1080'];
const MAX_DURATION = 30 * 60;           // 30 minutes
const AS_VIDEO_LIMIT = 64 * 1024 * 1024;   // au-delà : envoi en document
const MAX_SIZE = 200 * 1024 * 1024;

function runYtDlp(args) {
    const { cmd, prefix } = resolveYtDlp();
    return new Promise((resolve, reject) => {
        const child = spawn(cmd, [...prefix, ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
        let stderr = '';
        const timer = setTimeout(() => {
            child.kill('SIGKILL');
            reject(new Error('Téléchargement trop long (10 min)'));
        }, 10 * 60 * 1000);
        child.stderr.on('data', d => { stderr = (stderr + d).slice(-1500); });
        child.once('error', error => { clearTimeout(timer); reject(error); });
        child.once('close', code => {
            clearTimeout(timer);
            if (code === 0) return resolve();
            reject(new Error(stderr.trim() || `yt-dlp code ${code}`));
        });
    });
}

async function sendYouTubeVideo(sock, chatId, message, url, quality = '480') {
    const id = extractVideoId(url);
    if (!id) throw new Error('Lien YouTube invalide.');
    const height = QUALITIES.includes(String(quality)) ? String(quality) : '480';

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'machinebot-video-'));
    const cookies = await resolveCookiesPath();
    try {
        const args = [
            '--no-playlist', '--no-warnings', '--no-progress',
            '--socket-timeout', '20', '--retries', '2',
            // H.264 + AAC : lisible par WhatsApp
            '-f', 'bv*+ba/b',
            '-S', `vcodec:h264,res:${height},acodec:aac`,
            '--merge-output-format', 'mp4',
            '--remux-video', 'mp4',
            '--match-filter', `duration <= ${MAX_DURATION}`,
            '--js-runtimes', findJsRuntime(),
            '--remote-components', 'ejs:github',
            '-o', path.join(dir, 'video.%(ext)s')
        ];

        try {
            args.push('--proxy', await startDnsProxy());
        } catch (error) {
            console.warn('[video] proxy DNS indisponible:', error.message);
        }

        // copie privée : yt-dlp réécrit le fichier cookies qu'on lui donne
        if (cookies.path) {
            const copy = path.join(dir, 'cookies.txt');
            await fs.copyFile(cookies.path, copy);
            await fs.chmod(copy, 0o600);
            args.push('--cookies', copy);
        }

        args.push('--', `https://www.youtube.com/watch?v=${id}`);
        await runYtDlp(args);

        const file = path.join(dir, 'video.mp4');
        const stat = await fs.stat(file).catch(() => null);
        if (!stat) throw new Error('Aucun fichier produit (vidéo de plus de 30 minutes ou en direct ?)');
        if (stat.size > MAX_SIZE) throw new Error('Vidéo trop lourde (plus de 200 Mo), essaie 360.');

        const big = stat.size > AS_VIDEO_LIMIT;
        await sock.sendMessage(chatId, {
            [big ? 'document' : 'video']: { url: file },
            mimetype: 'video/mp4',
            fileName: `${id}-${height}p.mp4`,
            caption: `🎬 ${height}p`
        }, { quoted: message });
    } finally {
        await fs.rm(dir, { recursive: true, force: true });
        if (cookies.tempDir) await fs.rm(cookies.tempDir, { recursive: true, force: true });
    }
}

function explainError(error) {
    const text = error?.message || '';
    if (error?.code === 'YTDLP_UNAVAILABLE') return 'yt-dlp ne démarre pas sur le serveur.';
    if (/not a bot|cookies/i.test(text)) return 'YouTube refuse la session : il faut renouveler les cookies.';
    return text.split('\n').pop().slice(0, 200);
}

module.exports = { sendYouTubeVideo, explainError, QUALITIES };
