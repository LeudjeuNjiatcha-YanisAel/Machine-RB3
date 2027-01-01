# Modifications : MACHINE VB3

## 1. Pourquoi *llama ne répondait plus

Groq a retiré `llama-3.3-70b-versatile` et `llama-3.1-8b-instant` le 16/08/2026 (offres gratuite et développeur),
et `gemma2-9b-it` en 2025. Les trois modèles de la liste échouaient donc.
Source : https://console.groq.com/docs/deprecations

### commands/ai.js, dans callMetaAI

    process.env.GROQ_MODEL,    // ton choix dans .env, essayé en premier
    "openai/gpt-oss-120b",     // remplaçant indiqué par Groq
    "openai/gpt-oss-20b",      // secours plus léger
    "qwen/qwen3.8-27b"         // dernier secours (modèle en « preview »)

La commande garde le nom *llama, mais la réponse ne vient plus d'un modèle Llama.

### commands/ai.js, dans aiCommand (second bug)

Avant : `const command = parts[0].toLowerCase();`
La suite compare avec `'*llama'`, `'*gpt'`, etc. Or les sessions 2 à 4 reçoivent un préfixe
au hasard (! # $ & ? %). Chez elles, `!llama` ne correspondait à rien.

    const command = '*' + parts[0].slice(1).toLowerCase();

- `parts[0]` : le premier mot, par exemple `!llama`
- `.slice(1)` : retire le premier caractère (le préfixe, déjà vérifié par main.js)
- `'*' + ...` : remet `*`, pour que les comparaisons existantes fonctionnent

## 2. Wisdom

Wisdom Gate s'appelle maintenant WisGate. Sa documentation (https://docs.wisgate.ai/guide/endpoint)
cite encore l'ancienne adresse à côté de la nouvelle.

    const WISDOM_BASE_URL = process.env.WISDOM_BASE_URL || "https://api.wisgate.ai/v1";
    // adresse lue dans .env, sinon la nouvelle adresse
    const wisdomKey = () => process.env.WISDOM_API_KEY || process.env.WISDOM;
    // accepte les deux noms de variable pour la clé

Non vérifié : la disponibilité de `deepseek-r1`, `gpt-5-nano` et `gemini-2.5-flash-image`.
Lance `npm run check:ia` (scripts/check-ia.js) avec ton fichier .env : OK ou ECHEC par modèle.

## 3. Page QR

Elle chargeait `qrcode` sans numéro de version. La version 1.5.4 ne contient plus le dossier `build/`,
le fichier demandé n'y est donc pas. La version 1.4.4 est maintenant dans `assets/vendor/`.

## 4. Design

| Élément | Choix |
|---|---|
| Titres | Bricolage Grotesque |
| Texte | Instrument Sans |
| Commandes, codes | JetBrains Mono |
| Couleurs | cobalt #2434c9, bleu nuit #0d1250, jaune #ffd23f, menthe #63e6be |

Polices et icônes sont servies par ton serveur (`assets/vendor/`), sans CDN.

Animations (toutes dans `assets/theme.css`, sauf la conversation et les places dans `assets/theme.js`) :

- `@view-transition` : fondu entre les pages (navigateurs compatibles)
- `demoChat()` : conversation d'exemple qui se joue sur l'accueil
- `slots()` : les 4 places s'allument selon `/status`
- `@keyframes scan` : ligne de balayage sur la page QR
- `.btn`, `.admin-card`, `.modal`, `.toast` : rebond au survol et à l'ouverture
- `.reveal` : apparition au défilement
- `prefers-reduced-motion` : tout est coupé si le système le demande

## 5. À corriger avant de mettre en ligne

- Le mot de passe admin est écrit en clair dans `index.html` : tout visiteur peut le lire.
- `/disconnect`, `/connect` et `/status` n'ont aucune authentification : n'importe qui peut voir les numéros
  et déconnecter une session.
