require('dns').setDefaultResultOrder('ipv4first');

const { spawn } = require('child_process');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

function spawnCapture(cmd, args, timeoutMs = 120000) {
    return new Promise((resolve, reject) => {
        const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = Buffer.alloc(0);
        let stderr = '';
        const timer = setTimeout(() => {
            try { child.kill('SIGKILL'); } catch {}
            reject(new Error(`${cmd} timeout après ${Math.round(timeoutMs / 1000)}s`));
        }, timeoutMs);

        child.stdout.on('data', (chunk) => {
            // keep only up to ~25MB in memory
            if (stdout.length < 25 * 1024 * 1024) {
                stdout = Buffer.concat([stdout, chunk]);
            }
        });
        child.stderr.on('data', (chunk) => {
            stderr = (stderr + chunk.toString()).slice(-800);
        });
        child.once('error', (error) => {
            clearTimeout(timer);
            reject(new Error(`Impossible de lancer ${cmd}: ${error.message}`));
        });
        child.once('close', (code) => {
            clearTimeout(timer);
            if (code === 0) return resolve({ stdout, stderr });
            reject(new Error(stderr.trim() || `${cmd} a quitté avec le code ${code}`));
        });
    });
}

async function downloadWithYtDlp(videoUrl, bitrate) {
    process.env.YTDL_NO_UPDATE = '1';
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'machinebot-audio-'));
    const outputPath = path.join(tempDir, 'audio.%(ext)s');
    const cookies = process.env.YT_COOKIES?.trim();

    try {
        const args = [
            '--no-update',
            '--no-playlist',
            '--no-warnings',
            '--no-progress',
            '--force-overwrites',
            '--no-check-certificates',
            '--prefer-free-formats',
            '--extractor-args', 'youtube:player_client=android,ios,web',
            '-f', 'bestaudio[ext=m4a]/bestaudio/best',
            '--extract-audio',
            '--audio-format', 'mp3',
            '--audio-quality', String(bitrate).replace(/[^0-9]/g, '') || '128',
            '-o', outputPath
        ];

        // Use node JS runtime for yt-dlp when available (helps YouTube extraction)
        try {
            const { execSync } = require('child_process');
            const nodePath = process.execPath || execSync('which node', {encoding:'utf8'}).trim();
            if (nodePath) args.unshift('--js-runtimes', `node:${nodePath}`);
        } catch {}

        if (cookies) {
            const cookiesPath = path.join(tempDir, 'cookies.txt');
            await fs.writeFile(cookiesPath, cookies, { mode: 0o600 });
            args.push('--cookies', cookiesPath);
        }

        args.push(videoUrl);

        let stderr = '';
        await new Promise((resolve, reject) => {
            const child = spawn('yt-dlp', args, { stdio: ['ignore', 'ignore', 'pipe'] });
            const timer = setTimeout(() => {
                try { child.kill('SIGKILL'); } catch {}
                reject(new Error('yt-dlp timeout'));
            }, 180000);
            child.stderr.on('data', (chunk) => {
                stderr = (stderr + chunk.toString()).slice(-1000);
            });
            child.once('error', (error) => {
                clearTimeout(timer);
                reject(new Error(`Could not start yt-dlp: ${error.message}`));
            });
            child.once('close', (code) => {
                clearTimeout(timer);
                if (code === 0) return resolve();
                reject(new Error(stderr.trim() || `yt-dlp exited with code ${code}`));
            });
        });

        const audio = await fs.readFile(path.join(tempDir, 'audio.mp3'));
        if (!audio.length) throw new Error('yt-dlp a produit un fichier audio vide');
        return audio;
    } finally {
        await fs.rm(tempDir, { recursive: true, force: true });
    }
}

function pickYtdl() {
    try { return require('@distube/ytdl-core'); } catch {}
    try { return require('ytdl-core'); } catch {}
    return null;
}

async function downloadWithYtdlCore(videoUrl, bitrate) {
    const ytdl = pickYtdl();
    if (!ytdl) throw new Error('ytdl-core indisponible');
    if (!ytdl.validateURL(videoUrl)) throw new Error('URL YouTube invalide pour ytdl-core');

    const info = await ytdl.getInfo(videoUrl, {
        requestOptions: {
            headers: {
                'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
            }
        }
    });

    // choose best audio-only format
    const audioFormats = ytdl.filterFormats(info.formats, 'audioonly');
    const preferred = audioFormats
        .filter(f => f.mimeType && f.mimeType.includes('audio/mp4'))
        .sort((a, b) => (b.audioBitrate || 0) - (a.audioBitrate || 0))[0]
        || audioFormats.sort((a, b) => (b.audioBitrate || 0) - (a.audioBitrate || 0))[0]
        || info.formats.find(f => f.hasAudio && !f.hasVideo)
        || info.formats.find(f => f.hasAudio);

    if (!preferred || !preferred.url) {
        throw new Error('Aucun format audio trouvé via ytdl-core');
    }

    // Download audio stream then convert to mp3 via ffmpeg
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'machinebot-ytdl-'));
    const inputPath = path.join(tempDir, 'input.audio');
    const outputPath = path.join(tempDir, 'out.mp3');
    try {
        const res = await fetch(preferred.url, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
            }
        });
        if (!res.ok) throw new Error(`Téléchargement audio HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        if (!buf.length) throw new Error('Flux audio vide');
        await fs.writeFile(inputPath, buf);

        const br = String(bitrate).replace(/[^0-9]/g, '') || '128';
        await spawnCapture('ffmpeg', [
            '-y', '-hide_banner', '-loglevel', 'error',
            '-i', inputPath,
            '-vn',
            '-acodec', 'libmp3lame',
            '-b:a', `${br}k`,
            outputPath
        ], 120000);

        const audio = await fs.readFile(outputPath);
        if (!audio.length) throw new Error('ffmpeg a produit un mp3 vide');
        return audio;
    } finally {
        await fs.rm(tempDir, { recursive: true, force: true });
    }
}

async function downloadAudio(videoUrl, bitrate) {
    const errors = [];

    // 1) yt-dlp (best when it works / up to date)
    try {
        const audio = await downloadWithYtDlp(videoUrl, bitrate);
        return audio;
    } catch (e) {
        errors.push(`yt-dlp: ${e.message}`);
        console.warn('[downloadAudio] yt-dlp failed:', e.message);
    }

    // 2) ytdl-core fallback (no external yt-dlp binary dependency)
    try {
        const audio = await downloadWithYtdlCore(videoUrl, bitrate);
        return audio;
    } catch (e) {
        errors.push(`ytdl-core: ${e.message}`);
        console.warn('[downloadAudio] ytdl-core failed:', e.message);
    }

    throw new Error(`Échec téléchargement audio. ${errors.join(' | ')}`);
}

module.exports = downloadAudio;
