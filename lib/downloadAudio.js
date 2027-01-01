require('./dnsFallback').installDnsFallback();
const { startDnsProxy } = require('./dnsProxy');

const { spawn } = require('child_process');
const { resolveYtDlp } = require('./ytDlp');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const NETWORK_PATTERN = /EAI_AGAIN|ENOTFOUND|ETIMEOUT|temporary failure in name resolution|Failed to resolve|500|502|503|timeout|ECONNRESET|ECONNREFUSED|socket hang up|Unable to download/i;

function isNetworkError(error) {
    return NETWORK_PATTERN.test(`${error?.code || ''} ${error?.message || ''}`);
}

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
            stderr = (stderr + chunk.toString()).slice(-1200);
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

function extractVideoId(videoUrl) {
    const match = String(videoUrl || '').match(/(?:youtu\.be\/|(?:www\.|m\.|music\.)?youtube\.com\/(?:watch\?v=|v\/|embed\/|shorts\/))([a-zA-Z0-9_-]{11})/);
    return match ? match[1] : null;
}

function toMusicUrl(videoUrl) {
    const id = extractVideoId(videoUrl);
    return id ? `https://music.youtube.com/watch?v=${id}` : null;
}

// yt-dlp exige un JS runtime récent pour résoudre les défis YouTube :
// Node >= 22, Deno >= 2.3 ou Bun >= 1.2.11 (Node 20 n'est plus supporté).
function findJsRuntime() {
    const override = process.env.YT_JS_RUNTIME?.trim();
    if (override) return override;

    const fsSync = require('fs');
    const nvmDir = path.join(os.homedir(), '.nvm/versions/node');
    try {
        const versions = fsSync.readdirSync(nvmDir)
            .map(v => ({ v, major: Number(v.replace(/^v/, '').split('.')[0]) }))
            .filter(x => x.major >= 22)
            .sort((a, b) => b.major - a.major);
        if (versions.length) {
            const bin = path.join(nvmDir, versions[0].v, 'bin/node');
            if (fsSync.existsSync(bin)) return `node:${bin}`;
        }
    } catch {}

    return `node:${process.execPath}`;
}

async function runYtDlp(targetUrl, bitrate, proxyUrl, cookiesPath) {
    process.env.YTDL_NO_UPDATE = '1';
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'machinebot-audio-'));
    const outputPath = path.join(tempDir, 'audio.%(ext)s');

    try {
        const args = [
            '--no-update',
            '--no-playlist',
            '--no-warnings',
            '--no-progress',
            '--force-overwrites',
            '--no-check-certificates',
            '--socket-timeout', '20',
            '--retries', '2',
            '--extractor-retries', '2',
            '-f', 'bestaudio[ext=m4a]/bestaudio/best',
            '--extract-audio',
            '--audio-format', 'mp3',
            '--audio-quality', String(bitrate).replace(/[^0-9]/g, '') || '128',
            '-o', outputPath
        ];

        // Le proxy local résout les DNS via Node (secours inclus) pour yt-dlp
        if (proxyUrl) args.push('--proxy', proxyUrl);

        // Permet à yt-dlp de résoudre les défis JS YouTube si nécessaire
        args.push('--js-runtimes', findJsRuntime(), '--remote-components', 'ejs:github');

        if (cookiesPath) args.push('--cookies', cookiesPath);

        args.push(targetUrl);

        let stderr = '';
        await new Promise((resolve, reject) => {
            const { cmd, prefix } = resolveYtDlp();
            const child = spawn(cmd, [...prefix, ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
            const timer = setTimeout(() => {
                try { child.kill('SIGKILL'); } catch {}
                reject(new Error('yt-dlp timeout'));
            }, 180000);
            child.stderr.on('data', (chunk) => {
                stderr = (stderr + chunk.toString()).slice(-1200);
            });
            child.once('error', (error) => {
                clearTimeout(timer);
                reject(new Error(`Impossible de lancer yt-dlp: ${error.message}`));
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

let ytDlpVersionChecked = false;
async function checkYtDlpVersion() {
    if (ytDlpVersionChecked) return;
    try {
        const match = resolveYtDlp().version.match(/^(\d{4})\.(\d{1,2})\.(\d{1,2})/);
        ytDlpVersionChecked = true;
        if (!match) return;
        const version = Number(match[1]) * 10000 + Number(match[2]) * 100 + Number(match[3]);
        if (version < 20260300) {
            console.warn('[downloadAudio] yt-dlp obsolète (' + match[0] + '). Mets-le à jour : python3 -m pip install --user -U yt-dlp');
        }
    } catch {}
}

async function resolveCookiesPath() {
    const raw = process.env.YT_COOKIES?.trim();
    if (!raw) return { path: null, tempDir: null };

    // Accepte soit un chemin vers un fichier cookies, soit le contenu inline.
    const asPath = raw.startsWith('~') ? path.join(os.homedir(), raw.slice(1)) : raw;
    try {
        const stat = await fs.stat(asPath);
        if (stat.isFile()) {
            return { path: asPath, tempDir: null };
        }
    } catch {
        // Pas un chemin existant : on traite la valeur comme contenu inline.
    }

    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'machinebot-cookies-'));
    const cookiesPath = path.join(tempDir, 'cookies.txt');
    await fs.writeFile(cookiesPath, raw, { mode: 0o600 });
    return { path: cookiesPath, tempDir };
}

async function downloadWithYtDlp(videoUrl, bitrate, proxyUrl) {
    resolveYtDlp(); // échoue tout de suite, sans 4 tentatives inutiles
    await checkYtDlpVersion();
    const { path: cookiesPath, tempDir: cookiesTempDir } = await resolveCookiesPath();

    // music.youtube.com contourne les restrictions PO Token / bot sur certaines IP,
    // on l'essaie en premier puis l'URL d'origine en secours.
    const candidates = [...new Set([toMusicUrl(videoUrl), videoUrl].filter(Boolean))];
    const errors = [];

    try {
        for (const candidate of candidates) {
            for (let attempt = 1; attempt <= 2; attempt++) {
                try {
                    return await runYtDlp(candidate, bitrate, proxyUrl, cookiesPath);
                } catch (error) {
                    const label = candidate.includes('music.youtube.com') ? 'yt-music' : 'youtube';
                    errors.push(`${label}: ${error.message}`);
                    console.warn(`[downloadAudio] yt-dlp ${label} tentative ${attempt}/2 échouée: ${error.message.slice(-250)}`);
                    // Ne pas réessayer quand YouTube bloque l'IP (403/429/bot) :
                    // on passe directement à l'autre domaine.
                    if (attempt < 2 && isNetworkError(error)) {
                        await new Promise(r => setTimeout(r, 800 * attempt));
                        continue;
                    }
                    break;
                }
            }
        }
    } finally {
        if (cookiesTempDir) {
            await fs.rm(cookiesTempDir, { recursive: true, force: true });
        }
    }

    throw new Error(errors.join(' | '));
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
    let proxyUrl;
    try {
        proxyUrl = await startDnsProxy();
    } catch (error) {
        console.warn('[downloadAudio] proxy DNS local indisponible:', error.message);
    }

    let ytDlpMissing = null;

    // 1) yt-dlp (via YouTube Music + proxy DNS)
    try {
        const audio = await downloadWithYtDlp(videoUrl, bitrate, proxyUrl);
        return audio;
    } catch (e) {
        errors.push(`yt-dlp: ${e.message}`);
        if (e.code === 'YTDLP_UNAVAILABLE') {
            ytDlpMissing = e;
            console.warn('[downloadAudio]', e.message);
        }
    }

    // 2) ytdl-core fallback
    try {
        const audio = await downloadWithYtdlCore(videoUrl, bitrate);
        return audio;
    } catch (e) {
        errors.push(`ytdl-core: ${e.message}`);
        console.warn('[downloadAudio] ytdl-core failed:', e.message);
    }

    // ytdl-core n'utilise pas les cookies : si yt-dlp n'a pas démarré, ils n'ont pas été testés.
    if (ytDlpMissing) {
        throw new Error('Échec téléchargement audio. yt-dlp ne peut pas être lancé sur le serveur : lance `npm run check:music`.');
    }

    const hasCookies = Boolean(process.env.YT_COOKIES?.trim());
    const blocked = errors.some(e => /403|429|bot|Sign in to confirm|unavailable|No video formats found|Requested format is not available/i.test(e));
    let hint = '';
    if (blocked && !hasCookies) {
        hint = ' YouTube bloque cette IP : ajoute YT_COOKIES dans .env (cookies YouTube exportés, format Netscape).';
    } else if (blocked && hasCookies) {
        hint = ' Cookies YouTube refusés (session invalide, expirée ou liée à une autre IP) : ré-exporte cookies.txt depuis un navigateur connecté à YouTube sur CETTE machine, vérifie avec `npm run check:music`, puis redémarre le bot.';
    }
    const detail = errors[0] ? ` (${errors[0].slice(0, 180)})` : '';
    throw new Error(`Échec téléchargement audio.${hint}${hint ? '' : detail}`);
}

module.exports = downloadAudio;
// réutilisés par lib/downloadVideo.js
module.exports.findJsRuntime = findJsRuntime;
module.exports.resolveCookiesPath = resolveCookiesPath;
module.exports.extractVideoId = extractVideoId;
