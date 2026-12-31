const yts = require('yt-search');

const TRANSIENT_PATTERN = /EAI_AGAIN|EAI_FAIL|ENOTFOUND|ETIMEOUT|ESERVFAIL|ECONNRESET|ECONNREFUSED|EPIPE|EHOSTUNREACH|ENETUNREACH|socket hang up|timeout|temporary failure in name resolution|getaddrinfo/i;

function isTransientError(error) {
    return TRANSIENT_PATTERN.test(`${error?.code || ''} ${error?.message || ''}`);
}

/**
 * Recherche YouTube avec retries sur les erreurs réseau/DNS transitoires.
 * Le secours DNS est installé par lib/dnsFallback au démarrage du bot.
 */
async function searchYouTube(query, { attempts = 3, baseDelayMs = 600 } = {}) {
    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
            return await yts(query);
        } catch (error) {
            lastError = error;
            console.warn(`[youtubeSearch] tentative ${attempt}/${attempts} échouée (${error?.code || 'network'}): ${error?.message || error}`);
            if (attempt < attempts && isTransientError(error)) {
                await new Promise(resolve => setTimeout(resolve, baseDelayMs * attempt));
                continue;
            }
            break;
        }
    }

    const wrapped = new Error(
        isTransientError(lastError)
            ? 'Impossible de joindre YouTube (réseau ou DNS indisponible). Réessaie dans un instant.'
            : `Recherche YouTube impossible : ${lastError?.message || 'erreur inconnue'}`
    );
    wrapped.code = lastError?.code;
    wrapped.cause = lastError;
    throw wrapped;
}

function formatSearchError(error) {
    if (isTransientError(error)) {
        return '❌ Impossible de joindre YouTube (problème réseau/DNS). Vérifie la connexion et réessaie dans un instant.';
    }
    return '❌ Erreur lors de la recherche YouTube. Réessaie.';
}

module.exports = { searchYouTube, formatSearchError, isTransientError };
