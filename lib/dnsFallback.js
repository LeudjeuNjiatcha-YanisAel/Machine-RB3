/**
 * Résilience DNS pour Node.js.
 *
 * Sur certaines machines, le stub systemd-resolved (127.0.0.53) répond
 * intermittemment EAI_AGAIN / ENOTFOUND. Node utilise getaddrinfo (système)
 * pour dns.lookup, donc dns.setServers() ne suffit pas : on intercepte
 * dns.lookup et on retente via un résolveur c-ares vers des DNS publics.
 */
const dns = require('dns');

const DEFAULT_FALLBACK_SERVERS = ['1.1.1.1', '8.8.8.8', '9.9.9.9'];
const DNS_ERROR_CODES = new Set([
    'EAI_AGAIN', 'EAI_FAIL', 'EAI_NONAME', 'EAI_NODATA',
    'ENOTFOUND', 'ETIMEOUT', 'ESERVFAIL', 'ENETUNREACH'
]);
const RESOLVE_TIMEOUT_MS = 3000;

function getFallbackServers() {
    const custom = (process.env.DNS_FALLBACK_SERVERS || '')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
    return custom.length ? custom : DEFAULT_FALLBACK_SERVERS;
}

function isDnsFailure(error) {
    return Boolean(error && DNS_ERROR_CODES.has(error.code));
}

function withTimeout(promise, ms) {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`DNS fallback timeout (${ms}ms)`)), ms);
        })
    ]).finally(() => clearTimeout(timer));
}

function installDnsFallback({ lookup = dns.lookup.bind(dns), servers = getFallbackServers(), target = dns } = {}) {
    if (target.__machineBotDnsFallbackInstalled) return target;
    target.__machineBotDnsFallbackInstalled = true;

    try { target.setDefaultResultOrder('ipv4first'); } catch {}

    let resolver;
    try {
        resolver = new dns.Resolver();
        resolver.setServers(servers);
    } catch (error) {
        console.warn('[dnsFallback] impossible de configurer le résolveur de secours:', error.message);
        return target;
    }

    // Quand le DNS système est en panne, getaddrinfo peut mettre ~10s par
    // requête avant EAI_AGAIN. On court-circuite pendant ce délai de grâce.
    const COOLDOWN_MS = 30000;
    let systemDnsDownUntil = 0;

    function isPublicHostname(hostname) {
        return Boolean(hostname) &&
            hostname !== 'localhost' &&
            !hostname.endsWith('.local') &&
            !hostname.endsWith('.home') &&
            !/^\d+\.\d+\.\d+\.\d+$/.test(hostname) &&
            hostname.includes('.');
    }

    function resolveFamily(hostname, family) {
        const method = family === 6 ? 'resolve6' : 'resolve4';
        return new Promise((resolve, reject) => {
            resolver[method](hostname, (error, addresses) => {
                if (error) return reject(error);
                resolve((addresses || []).map(address => ({
                    address: typeof address === 'string' ? address : address.address,
                    family
                })));
            });
        });
    }

    async function resolveFallback(hostname, options) {
        const families = options.family === 6 ? [6, 4] : [4, 6];
        for (const family of families) {
            try {
                const addresses = await withTimeout(resolveFamily(hostname, family), RESOLVE_TIMEOUT_MS);
                if (addresses.length) return options.all ? addresses : addresses[0];
            } catch {}
        }
        throw new Error(`Aucune adresse trouvée pour ${hostname}`);
    }

    function deliverFallback(hostname, options, callback, reason, onFailure) {
        return resolveFallback(hostname, options)
            .then(result => {
                console.warn(`[dnsFallback] ${reason} -> secours OK`);
                if (options.all) return callback(null, result);
                return callback(null, result.address, result.family);
            })
            .catch(() => {
                const error = Object.assign(new Error(`getaddrinfo EAI_AGAIN ${hostname}`), { code: 'EAI_AGAIN' });
                if (onFailure) return onFailure(error);
                return callback(error);
            });
    }

    function lookupWithFallback(hostname, options, callback) {
        if (typeof options === 'function') {
            callback = options;
            options = {};
        }
        options = options || {};

        if (Date.now() < systemDnsDownUntil && isPublicHostname(hostname)) {
            return deliverFallback(hostname, options, callback, `DNS système indisponible (${hostname})`, error => {
                // Le secours a échoué : on retente le DNS système au cas où il est rétabli.
                return lookup(hostname, options, (systemError, address, family) => {
                    if (!systemError) {
                        systemDnsDownUntil = 0;
                        return callback(null, address, family);
                    }
                    return callback(error);
                });
            });
        }

        return lookup(hostname, options, (error, address, family) => {
            if (!error) return callback(null, address, family);
            if (!isDnsFailure(error)) return callback(error);

            systemDnsDownUntil = Date.now() + COOLDOWN_MS;
            return deliverFallback(hostname, options, callback, `DNS système en échec (${error.code} pour ${hostname})`);
        });
    }

    target.lookup = lookupWithFallback;

    // Certaines librairies utilisent l'API promises au lieu de dns.lookup
    if (target.promises && typeof target.promises.lookup === 'function') {
        const originalPromiseLookup = target.promises.lookup.bind(target.promises);
        target.promises.lookup = async function (hostname, options) {
            try {
                return await originalPromiseLookup(hostname, options);
            } catch (error) {
                if (!isDnsFailure(error)) throw error;
                systemDnsDownUntil = Date.now() + COOLDOWN_MS;
                const opts = typeof options === 'number' ? { family: options } : (options || {});
                const result = await resolveFallback(hostname, opts);
                console.warn(`[dnsFallback] DNS système en échec (${error.code} pour ${hostname}) -> secours OK (promises)`);
                return result;
            }
        };
    }

    return target;
}

module.exports = {
    installDnsFallback,
    isDnsFailure,
    getFallbackServers,
    DEFAULT_FALLBACK_SERVERS
};
