/**
 * Proxy CONNECT local qui résout les noms via dns.lookup (avec secours DNS).
 *
 * yt-dlp est un processus Python : il utilise getaddrinfo du système et ne
 * bénéficie donc pas du fallback installé dans Node. En lui passant ce proxy
 * local, toutes ses connexions HTTPS sont résolues par Node, ce qui contourne
 * un systemd-resolved défaillant (EAI_AGAIN).
 */
const dns = require('dns');
const http = require('http');
const net = require('net');

let proxyPromise = null;

function lookupFirst(hostname) {
    return new Promise((resolve, reject) => {
        dns.lookup(hostname, { all: true }, (error, addresses) => {
            if (error) return reject(error);
            const ipv4 = addresses.find(a => a.family === 4);
            resolve((ipv4 || addresses[0]).address);
        });
    });
}

function pipeSockets(a, b) {
    a.pipe(b);
    b.pipe(a);
    a.on('error', () => b.destroy());
    b.on('error', () => a.destroy());
}

async function startDnsProxy() {
    if (proxyPromise) return proxyPromise;

    proxyPromise = new Promise((resolve, reject) => {
        const server = http.createServer((req, res) => {
            const [rawHost, rawPort] = (req.url || '').replace(/^https?:\/\//, '').split('/')[0].split(':');
            const host = rawHost || req.headers.host;
            const port = Number(rawPort) || 80;
            lookupFirst(host)
                .then(address => {
                    const upstream = http.request({
                        host: address,
                        port,
                        method: req.method,
                        path: req.url,
                        headers: { ...req.headers, host }
                    }, upstreamRes => {
                        res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
                        upstreamRes.pipe(res);
                    });
                    upstream.on('error', () => {
                        if (!res.headersSent) res.writeHead(502);
                        res.end();
                    });
                    req.pipe(upstream);
                })
                .catch(() => {
                    if (!res.headersSent) res.writeHead(502);
                    res.end();
                });
        });

        server.on('connect', async (req, clientSocket, head) => {
            const [host, rawPort] = (req.url || '').split(':');
            const port = Number(rawPort) || 443;
            try {
                const address = await lookupFirst(host);
                const upstream = net.connect({ host: address, port });
                upstream.once('connect', () => {
                    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
                    if (head && head.length) upstream.write(head);
                    pipeSockets(upstream, clientSocket);
                });
                upstream.once('error', () => clientSocket.destroy());
                clientSocket.once('error', () => upstream.destroy());
            } catch {
                clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
            }
        });

        server.on('error', error => {
            proxyPromise = null;
            reject(error);
        });

        server.listen(0, '127.0.0.1', () => {
            server.unref();
            resolve(`http://127.0.0.1:${server.address().port}`);
        });
    });

    return proxyPromise;
}

module.exports = { startDnsProxy };
