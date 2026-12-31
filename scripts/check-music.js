/**
 * Diagnostic rapide de la chaîne musique :
 * node scripts/check-music.js [--download]
 */
require('dotenv').config();
const dns = require('dns');
const fs = require('fs');
const os = require('os');
const path = require('path');

const rawSystemLookup = dns.lookup.bind(dns);
require('../lib/dnsFallback').installDnsFallback();
const { startDnsProxy } = require('../lib/dnsProxy');
const { searchYouTube } = require('../lib/youtubeSearch');
const downloadAudio = require('../lib/downloadAudio');
const { resolveYtDlp } = require('../lib/ytDlp');

async function checkCookieSession(cookieText) {
    const entries = cookieText.split(/\r?\n/)
        .filter(l => l && !l.startsWith('#'))
        .map(l => l.split('\t'))
        .filter(p => p.length >= 7 && /(?:^|\.)youtube\.com$|(?:^|\.)google\.com$/i.test(p[0]));
    if (!entries.length) return 'aucun cookie YouTube trouvé';
    const header = entries.map(p => `${p[5]}=${p[6]}`).join('; ');
    try {
        const res = await fetch('https://www.youtube.com/account', {
            method: 'GET',
            redirect: 'manual',
            headers: {
                Cookie: header,
                'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/122.0.0.0 Safari/537.36'
            },
            signal: AbortSignal.timeout(10000)
        });
        const location = res.headers.get('location') || '';
        if (location.includes('accounts.google.com')) {
            return `session REFUSÉE (${new URL(location).pathname}) -> ré-exporte cookies.txt depuis CETTE IP`;
        }
        return res.status === 200 ? 'session YouTube valide' : `HTTP ${res.status}`;
    } catch (error) {
        return `vérification impossible (${error.message})`;
    }
}

async function main() {
    console.log('=== Diagnostic musique ===');

    const systemDns = await new Promise(resolve => {
        rawSystemLookup('www.youtube.com', (err, addr) => resolve(err ? `ÉCHEC (${err.code})` : addr));
    });
    console.log('DNS système        :', systemDns);

    const resolver = new dns.Resolver();
    resolver.setServers(['1.1.1.1', '8.8.8.8']);
    const fallbackDns = await new Promise(resolve => {
        resolver.resolve4('www.youtube.com', (err, addresses) => resolve(err ? `ÉCHEC (${err.code})` : addresses[0]));
    });
    console.log('DNS secours        :', fallbackDns);

    try {
        const { cmd, prefix, version } = resolveYtDlp();
        console.log('yt-dlp             :', version, `(${[cmd, ...prefix].join(' ')})`);
    } catch (error) {
        console.log('yt-dlp             :', error.message);
    }
    console.log('Node               :', process.version);

    const cookieSetting = process.env.YT_COOKIES?.trim();
    if (cookieSetting) {
        const rawPath = cookieSetting.startsWith('~')
            ? path.join(os.homedir(), cookieSetting.slice(1))
            : cookieSetting;
        let cookieText;
        let cookieInfo;
        try {
            const stat = fs.statSync(rawPath);
            if (stat.isFile()) {
                cookieText = fs.readFileSync(rawPath, 'utf8');
                const head = cookieText.split('\n')[0];
                cookieInfo = `fichier OK (${stat.size} octets, Netscape: ${head.includes('Netscape')})`;
            } else cookieInfo = 'chemin non valide';
        } catch {
            cookieText = cookieSetting;
            cookieInfo = cookieSetting.includes('# Netscape') ? 'contenu inline OK' : 'contenu inline invalide';
        }
        console.log('YT_COOKIES         :', cookieInfo);
        if (cookieText) console.log('Session cookies    :', await checkCookieSession(cookieText));
    } else {
        console.log('YT_COOKIES         : non défini');
    }

    const proxyUrl = await startDnsProxy();
    console.log('Proxy DNS local    :', proxyUrl);

    const search = await searchYouTube('la la la');
    console.log('Recherche YouTube  :', search.videos?.length || 0, 'résultats ->', search.videos?.[0]?.title);

    if (process.argv.includes('--download') && search.videos?.[0]?.url) {
        const audio = await downloadAudio(search.videos[0].url, '64k');
        console.log('Téléchargement MP3 : OK,', audio.length, 'octets');
    }
}

main().catch(error => {
    console.error('❌ Diagnostic échoué :', error.message);
    process.exitCode = 1;
});
