require('dns').setDefaultResultOrder('ipv4first');

const { spawn } = require('child_process');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

async function downloadAudio(videoUrl, bitrate) {
    process.env.YTDL_NO_UPDATE = '1';
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'machinebot-audio-'));
    const outputPath = path.join(tempDir, 'audio.%(ext)s');
    const cookies = process.env.YT_COOKIES?.trim();

    try {
        const args = [
            '-f', 'bestaudio[ext=m4a]/bestaudio/best',
            '--extract-audio',
            '--audio-format', 'mp3',
            '--audio-quality', bitrate,
            '--no-playlist',
            '--no-warnings',
            '-o', outputPath
        ];

        if (cookies) {
            const cookiesPath = path.join(tempDir, 'cookies.txt');
            await fs.writeFile(cookiesPath, cookies, { mode: 0o600 });
            args.push('--cookies', cookiesPath);
        }

        args.push(videoUrl);

        let stderr = '';
        await new Promise((resolve, reject) => {
            const child = spawn('yt-dlp', args, { stdio: ['ignore', 'ignore', 'pipe'] });
            child.stderr.on('data', (chunk) => {
                stderr = (stderr + chunk.toString()).slice(-400);
            });
            child.once('error', (error) => {
                reject(new Error(`Could not start yt-dlp: ${error.message}`, { cause: error }));
            });
            child.once('close', (code) => {
                if (code === 0) return resolve();
                reject(new Error(stderr.trim() || `yt-dlp exited with code ${code}`));
            });
        });

        const audio = await fs.readFile(path.join(tempDir, 'audio.mp3'));
        if (!audio.length) throw new Error('yt-dlp produced an empty audio file');
        return audio;
    } finally {
        await fs.rm(tempDir, { recursive: true, force: true });
    }
}

module.exports = downloadAudio;
