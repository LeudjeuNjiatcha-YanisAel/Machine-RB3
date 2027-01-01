// Teste les clés et les modèles IA : npm run check:ia
require('dotenv').config();
const OpenAI = require('openai');

const services = [
    {
        nom: 'Groq (*llama, *ai, transcription)',
        cle: process.env.GROQ_API_KEY || process.env.GROQ,
        url: 'https://api.groq.com/openai/v1',
        modeles: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'],
    },
    {
        nom: 'WisGate (*deepseek, *nano)',
        cle: process.env.WISDOM_API_KEY || process.env.WISDOM,
        url: process.env.WISDOM_BASE_URL || 'https://api.wisgate.ai/v1',
        modeles: ['deepseek-r1', 'gpt-5-nano', 'gpt-4o-mini', 'gpt-4.1-mini'],
    },
];

(async () => {
    for (const s of services) {
        console.log(`\n== ${s.nom}`);
        if (!s.cle) { console.log('  clé absente du fichier .env'); continue; }
        const client = new OpenAI({ apiKey: s.cle, baseURL: s.url, timeout: 30000, maxRetries: 0 });
        for (const model of s.modeles) {
            try {
                await client.chat.completions.create({ model, messages: [{ role: 'user', content: 'Dis OK' }] });
                console.log(`  OK     ${model}`);
            } catch (e) {
                console.log(`  ECHEC  ${model} : ${e.message}`);
            }
        }
    }
    console.log('\n*img (génération d\'image) n\'est pas testé : essaie-le depuis WhatsApp.');
})();
