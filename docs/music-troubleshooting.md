# Diagnostic et correction des commandes `*music` / `*play`

## Causes identifiées

1. **DNS système défaillant** : `getaddrinfo EAI_AGAIN www.youtube.com` vient du stub
   `systemd-resolved` (`127.0.0.53`). Les serveurs publics (`1.1.1.1`, `8.8.8.8`)
   répondent, mais le stub local échoue par intermittence, voire en continu.
   `yt-search` échoue donc avant même le téléchargement.
2. **yt-dlp obsolète** : version `2026.2.21` installée, alors que YouTube impose
   désormais SABR / PO Token. La version `2026.10.21` corrige une partie de ces
   extractions.
3. **Blocage YouTube par IP** : après plusieurs téléchargements, cette IP reçoit
   `Sign in to confirm you're not a bot` / `HTTP 403` / `429`. Sans cookies YouTube,
   aucun extracteur (yt-dlp, ytdl-core) ne peut télécharger depuis une IP marquée.

## Correctifs appliqués dans le bot

- `lib/dnsFallback.js` : intercepte `dns.lookup` (et `dns.promises.lookup`) et
  retente via `1.1.1.1` / `8.8.8.8` / `9.9.9.9` quand le DNS système échoue.
  Un délai de grâce évite d'attendre ~10 s par requête pendant une panne DNS.
  Personnalisable avec `DNS_FALLBACK_SERVERS=1.1.1.1,8.8.8.8`.
- `lib/dnsProxy.js` : petit proxy CONNECT local (`127.0.0.1`) qui résout les noms
  via Node, afin que le sous-processus Python `yt-dlp` ne dépende plus du DNS
  système défaillant.
- `lib/youtubeSearch.js` : recherche `yt-search` avec retries sur erreurs réseau/DNS
  et messages d'erreur explicites. Utilisé par `play`, `song`, `video`, `ytsearch`.
- `lib/downloadAudio.js` : passe par le proxy DNS, tente `music.youtube.com` avant
  `youtube.com` (contourne le PO Token sur certaines IP), retries ciblés,
  avertissement si `yt-dlp` est trop ancien, prise en charge de `YT_COOKIES`.
- `index.js` / `main.js` : installation du fallback DNS au démarrage.
- `commands/play.js`, `commands/song.js`, `commands/video.js`, `commands/ytsearch.js` :
  messages d'erreur utiles au lieu de `⚠️ Erreur système`, vignette facultative,
  noms de fichiers sécurisés.

## Réparer le DNS de la machine (recommandé)

Le contournement dans le bot fonctionne même si le DNS système est en panne, mais
il vaut mieux réparer `systemd-resolved` pour le reste du système :

```bash
resolvectl status
sudo resolvectl dns enp8s0 1.1.1.1 8.8.8.8 192.168.1.1
sudo resolvectl flush-caches
getent hosts www.youtube.com
```

## Mettre à jour yt-dlp

```bash
python3 -m pip install --user -U yt-dlp
yt-dlp --version   # >= 2026.3 recommandé
```

## Si YouTube bloque l'IP de la machine

Ajouter un cookie YouTube valide dans `.env` :

```env
YT_COOKIES=/chemin/vers/cookies.txt
```

`YT_COOKIES` accepte **soit un chemin vers un fichier**, **soit le contenu brut**
du fichier cookies. Format `Netscape HTTP Cookie File` (exporté depuis un navigateur
connecté à YouTube, par exemple avec l'extension « Get cookies.txt LOCALLY »).
Si tu donnes un chemin, le bot l'utilise directement ; si tu donnes le contenu,
il l'écrit temporairement dans un fichier `0600` puis le supprime.

⚠️ Un cookie ne sert à rien s'il est expiré, exporté depuis une autre IP/session,
ou si le compte qui l'a généré est lui-même limité par YouTube. Vérification rapide :

```bash
npm run check:music
```

Si la ligne `Session cookies` indique `session REFUSÉE (/CookieMismatch)` ou
`/ServiceLogin`, Google a invalidé la session liée à ces cookies (typiquement :
export faits depuis une autre IP, ou session révoquée). Dans ce cas:

1. Ouvre YouTube **dans le navigateur de cette machine** (même IP que le bot),
   connecte-toi au compte Google, puis ré-exporte `cookies.txt` avec
   « Get cookies.txt LOCALLY » **sans changer d'IP / sans VPN** entre l'export et le bot.
2. Redémarre le bot et relance `npm run check:music` : la ligne doit afficher
   `session YouTube valide`.
3. Si `/account` renvoie toujours `CookieMismatch`, utilise une IP non marquée
   (serveur VPN/VM) et exporte les cookies depuis cette IP.

Note : `yt-dlp` a aussi besoin d'un runtime JS récent (Node >= 22 ou Deno >= 2.3)
pour résoudre les défis YouTube ; `lib/downloadAudio.js` sélectionne
automatiquement Node >= 22 installé via nvm, ou utilise `YT_JS_RUNTIME` pour
forcer un binaire (`node:/chemin/node`, `deno:/chemin/deno`).

## Vérification

```bash
npm test                          # 7 tests : DNS, proxy, recherche, téléchargement, commandes
npm run check:music               # état DNS / yt-dlp / recherche
npm run check:music -- --download # + test de téléchargement MP3
```
