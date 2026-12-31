/**
 * Trouve un yt-dlp réellement exécutable.
 * Ordre : YT_DLP_PATH, PATH, emplacements connus, module Python.
 */
const { spawnSync } = require('child_process');
const os = require('os');
const path = require('path');

let cached = null;

function candidates() {
    const list = [];
    const override = process.env.YT_DLP_PATH?.trim();
    if (override) list.push([override]);
    list.push(
        ['yt-dlp'],
        [path.join(os.homedir(), '.local/bin/yt-dlp')],
        ['/usr/local/bin/yt-dlp'],
        ['/usr/bin/yt-dlp'],
        ['python3', '-m', 'yt_dlp']
    );
    return list;
}

function resolveYtDlp() {
    if (cached) return cached;

    const errors = [];
    for (const [cmd, ...prefix] of candidates()) {
        const result = spawnSync(cmd, [...prefix, '--version'], { encoding: 'utf8', timeout: 30000 });
        if (result.status === 0) {
            cached = { cmd, prefix, version: result.stdout.trim() };
            return cached;
        }
        const reason = result.error?.code || `code ${result.status}`;
        errors.push(`${[cmd, ...prefix].join(' ')} → ${reason}`);
    }

    // Aucun succès n'est mis en cache : une réparation est prise en compte sans redémarrage.
    const error = new Error(`yt-dlp introuvable ou non exécutable (${errors.join(' ; ')})`);
    error.code = 'YTDLP_UNAVAILABLE';
    throw error;
}

module.exports = { resolveYtDlp };
