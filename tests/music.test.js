const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const dns = require('dns');
const http = require('http');
const tls = require('tls');

require('../lib/dnsFallback').installDnsFallback();
const { installDnsFallback, isDnsFailure } = require('../lib/dnsFallback');
const { startDnsProxy } = require('../lib/dnsProxy');
const { searchYouTube, formatSearchError } = require('../lib/youtubeSearch');
const downloadAudio = require('../lib/downloadAudio');
const playCommand = require('../commands/play');
const songCommand = require('../commands/song');

function makeMessage(text) {
    return { message: { conversation: text }, key: { remoteJid: 'test@s.whatsapp.net', fromMe: false } };
}

function makeSock() {
    const sent = [];
    return {
        sent,
        async sendMessage(chatId, payload, opts) {
            sent.push({ chatId, payload, opts });
            return { key: { id: `test-${sent.length}` } };
        }
    };
}

function isBotBlocked(error) {
    return /403|429|bot|Sign in to confirm|bloque cette IP/i.test(`${error?.message || ''} ${(error?.cause?.message || '')}`);
}

function skipIfBotBlocked(t, error) {
    if (isBotBlocked(error)) {
        t.skip(`YouTube bloque temporairement cette IP (${error.message}). Configurer YT_COOKIES ou réessayer plus tard.`);
        return true;
    }
    return false;
}

test('dnsFallback: bascule vers DNS public quand getaddrinfo échoue (EAI_AGAIN)', async () => {
    const failingLookup = (hostname, options, cb) => {
        if (typeof options === 'function') { cb = options; options = {}; }
        cb(Object.assign(new Error(`getaddrinfo EAI_AGAIN ${hostname}`), { code: 'EAI_AGAIN' }));
    };
    const customDns = {
        ...dns,
        setDefaultResultOrder: dns.setDefaultResultOrder.bind(dns)
    };
    installDnsFallback({ lookup: failingLookup, target: customDns, servers: ['1.1.1.1', '8.8.8.8'] });

    const address = await new Promise((resolve, reject) => {
        customDns.lookup('www.youtube.com', (err, addr) => err ? reject(err) : resolve(addr));
    });
    assert.match(address, /^\d+\.\d+\.\d+\.\d+$/);
    assert.equal(isDnsFailure({ code: 'EAI_AGAIN' }), true);
    assert.equal(isDnsFailure({ code: 'ECONNREFUSED' }), false);
});

test('dnsProxy: tunnel CONNECT vers YouTube même avec DNS système en échec', async () => {
    const proxyUrl = await startDnsProxy();
    const url = new URL(proxyUrl);

    const ok = await new Promise((resolve, reject) => {
        const req = http.request({
            host: url.hostname,
            port: Number(url.port),
            method: 'CONNECT',
            path: 'www.youtube.com:443'
        });
        req.once('connect', (res, socket) => {
            if (res.statusCode !== 200) return reject(new Error(`CONNECT ${res.statusCode}`));
            const tlsSocket = tls.connect({ socket, servername: 'www.youtube.com' }, () => {
                tlsSocket.write('GET / HTTP/1.1\r\nHost: www.youtube.com\r\nConnection: close\r\n\r\n');
            });
            let data = '';
            tlsSocket.on('data', chunk => { data += chunk.toString(); });
            tlsSocket.on('end', () => resolve(/^HTTP\/1\.[01] 200/m.test(data)));
            tlsSocket.on('error', reject);
        });
        req.once('error', reject);
        req.end();
    });
    assert.equal(ok, true);
});

test('searchYouTube: retrouve les titres des commandes utilisateur', async () => {
    for (const query of ['la la la', 'around world']) {
        const result = await searchYouTube(query);
        assert.ok(result.videos?.length > 0, `aucun résultat pour "${query}"`);
        assert.match(result.videos[0].url, /youtube\.com|youtu\.be/);
    }
});

test('formatSearchError: message explicite sur erreur DNS/réseau', () => {
    const err = Object.assign(new Error('getaddrinfo EAI_AGAIN www.youtube.com'), { code: 'EAI_AGAIN' });
    assert.match(formatSearchError(err), /réseau\/DNS/i);
});

test('downloadAudio: produit un MP3 valide', { timeout: 240000 }, async (t) => {
    let audio;
    try {
        audio = await downloadAudio('https://www.youtube.com/watch?v=jNQXAC9IVRw', '64k');
    } catch (error) {
        if (skipIfBotBlocked(t, error)) return;
        throw error;
    }
    assert.ok(Buffer.isBuffer(audio) && audio.length > 10000, 'audio MP3 trop petit ou absent');
    assert.equal(audio.subarray(0, 3).toString('ascii').startsWith('ID3') || audio[0] === 0xff, true, 'en-tête MP3 invalide');
});

test('playCommand (*music la la la low): envoie la vignette puis le MP3', { timeout: 240000 }, async (t) => {
    const sock = makeSock();
    try {
        await playCommand(sock, 'test@s.whatsapp.net', makeMessage('*music la la la low'));
    } catch (error) {
        if (skipIfBotBlocked(t, error)) return;
        throw error;
    }
    const texts = sock.sent.map(m => m.payload.text || m.payload.caption || '');
    assert.ok(texts.some(t => /Téléchargement/.test(t)), 'message de téléchargement manquant');
    const errorMsg = sock.sent.find(m => /bloque|cookies/i.test(m.payload.text || ''));
    if (errorMsg) {
        t.skip(`YouTube bloque temporairement cette IP : ${errorMsg.payload.text}`);
        return;
    }
    const audioMsg = sock.sent.find(m => m.payload.audio);
    assert.ok(audioMsg, 'message audio manquant');
    assert.ok(audioMsg.payload.audio.length > 10000, 'audio vide');
    assert.equal(audioMsg.payload.mimetype, 'audio/mpeg');
    assert.match(audioMsg.payload.fileName, /\.mp3$/);
});

test('songCommand (*play around world low): envoie la vignette puis le MP3', { timeout: 240000 }, async (t) => {
    const search = await searchYouTube('around world');
    const videoId = search.videos?.[0]?.videoId;
    const cacheFile = path.join(__dirname, '../cache/music', `${videoId}-64k.mp3`);
    try { fs.unlinkSync(cacheFile); } catch {}

    const sock = makeSock();
    try {
        await songCommand(sock, 'test@s.whatsapp.net', makeMessage('*play around world low'));
    } catch (error) {
        if (skipIfBotBlocked(t, error)) return;
        throw error;
    }
    const texts = sock.sent.map(m => m.payload.text || m.payload.caption || '');
    assert.ok(texts.some(t => /Téléchargement en cours/.test(t)), 'message de téléchargement manquant');
    const errorMsg = sock.sent.find(m => /bloque|cookies/i.test(m.payload.text || ''));
    if (errorMsg) {
        t.skip(`YouTube bloque temporairement cette IP : ${errorMsg.payload.text}`);
        return;
    }
    const audioMsg = sock.sent.find(m => m.payload.audio);
    assert.ok(audioMsg, 'message audio manquant');
    assert.ok(audioMsg.payload.audio.length > 10000, 'audio vide');
});
