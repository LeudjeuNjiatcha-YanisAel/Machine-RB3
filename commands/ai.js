const { GoogleGenAI } = require('@google/genai');
const OpenAI = require("openai");
const fetch = require('node-fetch');
const axios = require('axios');
require('dotenv').config();
const Cerebras = require('@cerebras/cerebras_cloud_sdk').default;
const {Mistral} = require('@mistralai/mistralai');
const { downloadContentFromMessage } = require("@whiskeysockets/baileys")
const fs = require('fs');
const path = require('path');

async function downloadAudioMessage(message) {

    const stream = await downloadContentFromMessage(message.audioMessage, "audio")

    let buffer = Buffer.from([])

    for await (const chunk of stream) {
        buffer = Buffer.concat([buffer, chunk])
    }

    return buffer
}

async function callMetaAI(prompt) {

    const apiKey = process.env.GROQ_API_KEY || process.env.GROQ;
    if (!apiKey) throw new Error("GROQ_API_KEY manquante");

    const client = new OpenAI({
        apiKey,
        baseURL: "https://api.groq.com/openai/v1"
    });

    const models = [
        process.env.GROQ_MODEL,
        // Les anciens modèles Llama ont été retirés par Groq le 16/08/2026
        "openai/gpt-oss-120b",
        "openai/gpt-oss-20b",
        "qwen/qwen3.8-27b"
    ].filter(Boolean);

    let lastErr;
    for (const model of models) {
        try {
            const completion = await client.chat.completions.create({
                model,
                messages: [{ role: "user", content: prompt }]
            });

            const content = completion.choices?.[0]?.message?.content;
            if (content) return content;
        } catch (err) {
            lastErr = err;
            const msg = err?.message || "";
            // try next model on model/access errors, otherwise keep trying but remember
            if (!/model|not found|does not exist|access/i.test(msg) && !err?.code?.includes("model")) {
                // non-model error (auth/network) - still try next but don't spam
            }
        }
    }

    throw lastErr || new Error("Meta AI/Groq indisponible");
}

async function transcribeAudio(buffer) {
    try {

        const tempPath = path.join(__dirname, "temp_audio.ogg");
        fs.writeFileSync(tempPath, buffer);

        const apiKey = process.env.GROQ_API_KEY || process.env.GROQ;
        if (!apiKey) throw new Error("GROQ_API_KEY manquante");

        const client = new OpenAI({
            apiKey,
            baseURL: "https://api.groq.com/openai/v1"
        });

        const transcription = await client.audio.transcriptions.create({
            file: fs.createReadStream(tempPath),
            model: "whisper-large-v3-turbo"
        });

        fs.unlinkSync(tempPath); // supprime fichier temporaire

        return transcription.text;

    } catch (err) {
        console.error("Transcription error:", err.message);
        throw err;
    }
}

// Wisdom Gate s'appelle désormais WisGate (WISDOM_BASE_URL permet de changer d'adresse)
const WISDOM_BASE_URL = process.env.WISDOM_BASE_URL || "https://api.wisgate.ai/v1";
// L'ancienne adresse wisdom-gate.juheapi.com ne répondait plus : secours facultatif via .env
const WISDOM_BASE_URL_FALLBACK = process.env.WISDOM_FALLBACK_URL;
const wisdomKey = () => (process.env.WISDOM_API_KEY || process.env.WISDOM || '').trim();
const wisdomBases = () => [WISDOM_BASE_URL, WISDOM_BASE_URL_FALLBACK].filter((v, i, a) => v && a.indexOf(v) === i);

// Pas de relance automatique du SDK (2 par défaut) et 45 s maximum par essai
const wisdomClient = (apiKey, baseURL) => new OpenAI({ apiKey, baseURL, maxRetries: 0, timeout: 45000 });
// "Connection error." ne dit rien : la vraie cause (ENOTFOUND, ECONNRESET...) est dans err.cause
const detail = err => {
    const cause = err?.cause?.cause || err?.cause;
    return cause ? `${err.message} [${cause.code || cause.message}]` : err?.message;
};
// Adresse injoignable : inutile d'y essayer les autres modèles
// (un délai dépassé concerne le modèle : on essaie quand même le suivant)
const injoignable = err => err instanceof OpenAI.APIConnectionError && !(err instanceof OpenAI.APIConnectionTimeoutError);

async function callDeepSeek(prompt) {
    const apiKey = wisdomKey();
    if (!apiKey) throw new Error("WISDOM_API_KEY manquante");

    const models = [
        process.env.WISDOM_DEEPSEEK_MODEL,
        "deepseek-v3",
        "deepseek-r1"
    ].filter(Boolean);

    let lastErr;
    for (const baseURL of wisdomBases()) {
        const client = wisdomClient(apiKey, baseURL);
        for (const model of models) {
            try {
                const completion = await client.chat.completions.create({
                    model,
                    messages: [
                        {
                            role: "system",
                            content: "You are a powerful AI assistant inside a WhatsApp bot."
                        },
                        {
                            role: "user",
                            content: prompt
                        }
                    ],
                    temperature: 0.7
                });

                const content = completion.choices?.[0]?.message?.content;
                if (content) return content;
            } catch (err) {
                lastErr = lastErr || err;
                console.error(`DeepSeek WisGate error (${baseURL}, ${model}):`, detail(err));
                if (injoignable(err)) break;
            }
        }
    }

    throw lastErr || new Error("DeepSeek indisponible");
}

async function generateNanoBanana(prompt) {
    const apiKey = wisdomKey();
    if (!apiKey) throw new Error("WISDOM_API_KEY manquante");

    let lastErr;
    for (const baseURL of wisdomBases()) {
        try {
            const client = wisdomClient(apiKey, baseURL);
            const response = await client.images.generate({
                model: process.env.WISDOM_IMAGE_MODEL || "gemini-2.5-flash-image",
                prompt: prompt,
                size: "1024x1024"
            });

            const image_base64 = response.data?.[0]?.b64_json;
            if (!image_base64) throw new Error("Réponse image vide");
            return Buffer.from(image_base64, "base64");
        } catch (err) {
            lastErr = lastErr || err;
            console.error(`Nano Banana error (${baseURL}):`, detail(err));
        }
    }

    throw lastErr || new Error("Impossible de générer l'image");
}

async function callCerebras(prompt) {

    try {
        if (!process.env.CEREBRAS_API_KEY)
            throw new Error("CEREBRAS_API_KEY manquante");
        
        const cerebras = new Cerebras({
            apiKey: process.env.CEREBRAS_API_KEY
        });
        
        const completion = await cerebras.chat.completions.create({
            model: "gpt-oss-120b", // OU llama-3.1-70b si dispo
            messages: [
                {
                    role: "system",
                    content: "You are a powerful AI assistant inside a hacker-style WhatsApp bot."
                },
                {
                    role: "user",
                    content: prompt
                }
            ],
            temperature: 0.7
        });

        return completion.choices[0].message.content;

    } catch (err) {
        console.error("Cerebras error:", err.message);
        throw err;
    }
}

async function callOpenAI(prompt) {
    try {
        const apiKey = process.env.GEMINI;
        if (!apiKey) throw new Error('GEMINI_API_KEY manquante');

        const ai = new GoogleGenAI({ apiKey });

        const result = await ai.models.generateContent({
            model: "gemini-2.5-flash",
            contents: prompt
        });

        if (!result || !result.text)
            throw new Error("Réponse Gemini vide");

        return result.text;

    } catch (err) {
        console.error("Gemini error:", err.response?.data || err.message);
        throw err;
    }
}

async function callGPT5Nano(prompt) {
    try {

        const apiKey = wisdomKey();
        if (!apiKey) throw new Error("WISDOM_API_KEY manquante");

        const models = [
            process.env.WISDOM_NANO_MODEL,
            "deepseek-v3",
            "deepseek-r1",
            "gpt-5-nano",
            "gpt-4o-mini",
            "gpt-4.1-mini"
        ].filter((v, i, a) => a.indexOf(v) === i);

        let lastErr;
        for (const baseURL of wisdomBases()) {
            const client = wisdomClient(apiKey, baseURL);
            for (const model of models) {
                try {
                    const completion = await client.chat.completions.create({
                        model,
                        messages: [
                            {
                                role: "system",
                                content: "You are a powerful AI assistant inside a WhatsApp bot."
                            },
                            {
                                role: "user",
                                content: prompt
                            }
                        ],
                        temperature: 0.7
                    });

                    const content = completion.choices?.[0]?.message?.content;
                    if (content) return content;
                } catch (err) {
                    lastErr = lastErr || err;
                    console.error(`Nano WisGate error (${baseURL}, ${model}):`, detail(err));
                    if (injoignable(err)) break;
                }
            }
        }

        throw lastErr || new Error("GPT-5 Nano indisponible");

    } catch (err) {
        console.error("GPT-5 Nano error:", err.message);
        throw err;
    }
}

async function callGeminiOfficial(prompt) {
    const tryKeys = [
        process.env.GEMINI_API,
        process.env.GEMINI,
        process.env.GOOGLE_API,
        ...(process.env.AI_STUDIO ? process.env.AI_STUDIO.split(',') : [])
    ].map(k => (k || '').trim()).filter(Boolean);

    if (tryKeys.length === 0) throw new Error('Aucune clé Gemini configurée (GEMINI_API/AI_STUDIO)');

    let lastErr;
    for (let i = 0; i < tryKeys.length; i++) {
        const apiKey = tryKeys[i];
        try {
            const ai = new GoogleGenAI({ apiKey });
            const result = await ai.models.generateContent({
                model: "gemini-2.5-flash",
                contents: prompt
            });

            if (!result || !result.text)
                throw new Error("Réponse Gemini vide");

            return result.text;
        } catch (err) {
            lastErr = err;
            const msg = err?.response?.data || err?.message || err;
            console.error(`Gemini key ${i + 1} failed:`, typeof msg === 'string' ? msg : JSON.stringify(msg));
        }
    }

    throw lastErr || new Error('Toutes les clés Gemini ont échoué');
}

async function callMistral(prompt) {
    try {

        const apiKey = process.env.MISTRAL_API_KEY;
        if (!apiKey) throw new Error("MISTRAL_API_KEY manquante");

        const client = new Mistral({
            apiKey: apiKey
        });

        const response = await client.chat.complete({
            model: "mistral-medium-latest",
            messages: [
                {
                    role: "system",
                    content: "You are a powerful AI assistant inside a hacker-style WhatsApp bot. you are mr robot, a genius hacker who loves to help users with their questions. you answer in a concise and clear way, with a touch of humor and emojis."
                },
                {
                    role: "user",
                    content: prompt
                }
            ],
            temperature: 0.7,
            max_tokens: 2048
        });

        return response.choices[0].message.content;

    } catch (err) {
        console.error("Mistral error:", err.message);
        throw err;
    }
}

async function aiCommand(sock, chatId, message) {
    try {
        let text = '';

            if (message.message?.conversation) {
            text = message.message.conversation;
            }
            else if (message.message?.extendedTextMessage?.text) {
            text = message.message.extendedTextMessage.text;
            }
            else if (message.message?.imageMessage?.caption) {
            text = message.message.imageMessage.caption;
            }
            else if (message.message?.videoMessage?.caption) {
            text = message.message.videoMessage.caption;
            }

        const parts = text.trim().split(' ');
        // main.js a déjà vérifié le préfixe de la session (*, !, #, $...) :
        // on le remplace par "*" pour que les comparaisons ci-dessous fonctionnent partout
        const command = '*' + parts[0].slice(1).toLowerCase();
        const query = parts.slice(1).join(' ').trim();

        if (!query && command !== '*transcribe') {
            return sock.sendMessage(chatId, {
                text: '❌ Utilisation : *gpt question | *gemini question | *llama | *deepseek'
            }, { quoted: message });
        }

        await sock.sendMessage(chatId, { react: { text: '🤖', key: message.key } });

        if (command === '*gpt') {
            //  OpenAI
            try {
                const answer = await callOpenAI(query);
                if (answer) return sock.sendMessage(chatId, { text: answer }, { quoted: message });
            } catch (e) {
                console.error('OpenAI failed:', e.message);
            }

            //  Ici on teste plusieurs cles
            const keys = process.env.AI_STUDIO?.split(',');
            if(!keys || keys.length === 0)
            throw new Error('GEMINI_KEYS manquantes');

            for (let i = 0; i < keys.length ; i++)
            {
                const apiKey = keys[i].trim();
                try
                {
                    const api = new GoogleGenAI({ apiKey });

                    const result = await api.models.generateContent({
                        model: "gemini-2.5-flash",
                        contents: query
                    });


                    if (!result || !result.text)
                        throw new Error("Réponse Gemini vide");

                    if (result) return sock.sendMessage(chatId, { text: "*🧠 Machine AI :* \n "+result.text }, { quoted: message });

                } catch (err) {
                    console.log(`❌ Clé ${i + 1} erreur`);
                    
                }
            }
            return sock.sendMessage(chatId, {
                text: '❌ Toutes les clés Gemini ont échoué.'
            }, { quoted: message });
        }
        // === Gemini ===
        else if (command === '*gemini') {
            //  Gemini officiel
            try {
                const answer = await callGeminiOfficial(query);
                if (answer) return sock.sendMessage(chatId, { text: answer }, { quoted: message });
            } catch (e) {
                console.error('Gemini OFFICIEL failed:', e.message);
            }
            // teste d'autres cles
            const keys = process.env.AI_STUDIO?.split(',');
            
            if(!keys || keys.length === 0)
            throw new Error('GEMINI_KEYS manquantes');

            for (let i = 0; i < keys.length ; i++)
            {
                const apiKey = keys[i].trim();
                try
                {
                    const api = new GoogleGenAI({ apiKey });

                    const result = await api.models.generateContent({
                        model: "gemini-2.5-flash",
                        contents: query
                    });

                    if (!result || !result.text)
                        throw new Error("Réponse Gemini vide");

                    if (result) return sock.sendMessage(chatId, { text: "*✨ Machine AI Flash :* \n "+result.text }, { quoted: message });

                } catch (err) {
                    console.log(`❌ Clé ${i + 1} erreur`);
                }
            }
            return sock.sendMessage(chatId, {
                text: '❌ Toutes les clés Gemini ont échoué.'
            }, { quoted: message });
        }
        else if(command === '*image')
        {
            const img = await freeImage(query);

            await sock.sendMessage(chatId, {
                image: img,
                caption: "🖼️ Image générée par IA"
            }, { quoted: message });
               
        }

        else if (command === '*nano') {

            try {

                const answer = await callGPT5Nano(query);

                if (answer)
                    return sock.sendMessage(chatId, {
                        text: "*🧠 Machine AI GPT :*\n" + answer
                    }, { quoted: message });

            } catch (e) {

                console.error('GPT-5 Nano failed:', e.message);

                return sock.sendMessage(chatId, {
                    text: '❌ GPT-5 Nano indisponible.'
                }, { quoted: message });
            }
        }

        else if (command === '*deepseek') {
            try {

                const answer = await callDeepSeek(query);

                if (answer)
                    return sock.sendMessage(chatId, { text: "*🧠 Machine AI Deep:* \n" +answer }, { quoted: message });
            } 
            catch (e) {
                console.error('DeepSeek R1 Wisdom failed:', e.message);

                return sock.sendMessage(chatId, {
                    text: '❌ DeepSeek  indisponible.'
                }, { quoted: message });
            }
        }
        else if (command === '*llama' || command === '*ai') {
            try {
                const answer = await callMetaAI(query);
                if (answer)
                    return sock.sendMessage(chatId, { text:"*✨ Machine AI :* \n" +answer }, { quoted: message });

            } catch (e) {
                console.error('Meta AI failed:', e.message);
                return sock.sendMessage(chatId, {
                    text: '❌ Meta AI indisponible pour le moment.'
                }, { quoted: message });
            }
        }

        else if (command === '*cerebras') {
            try {
                const answer = await callCerebras(query);
                if (answer)
                    return sock.sendMessage(chatId, { text: "*🧠 Machine AI Cipher :* \n "+ answer }, { quoted: message });

            } catch (e) {
                console.error('Cerebras failed:', e.message);
                return sock.sendMessage(chatId, {
                    text: '❌ Cerebras indisponible.'
                }, { quoted: message });
            }
        }
        else if (command === '*img') {

            try {

                const img = await generateNanoBanana(query);

                await sock.sendMessage(chatId, {
                    image: img,
                    caption: "🍌 Image générée par Nano Banana"
                }, { quoted: message });

            } catch (e) {

                console.error("Nano Banana failed:", e.message);

                return sock.sendMessage(chatId, {
                    text: /no access|plan/i.test(e.message)
                        ? "❌ La génération d'image n'est pas incluse dans l'abonnement WisGate actuel."
                        : "❌ Impossible de générer l'image."
                }, { quoted: message });
            }
        }
        else if (command === "*transcribe") {
           const quoted = message.message?.extendedTextMessage?.contextInfo?.quotedMessage

            if (!quoted || !quoted.audioMessage) {
                return sock.sendMessage(chatId, {
                    text: "❌ Réponds à un vocal avec *transcribe"
                }, { quoted: message })
            }

            try {

                await sock.sendMessage(chatId, {
                    text: "🎤 transcription..."
                }, { quoted: message })

                const audioBuffer = await downloadAudioMessage(quoted)

                const text = await transcribeAudio(audioBuffer)

                await sock.sendMessage(chatId, {
                    text: `*Transcription :*\n\n${text}`
                }, { quoted: message })

            } catch (err) {

                console.log("Transcribe failed:", err)

                await sock.sendMessage(chatId, {
                    text: "❌ erreur pendant la transcription"
                }, { quoted: message })

            }
        }
        else if (command === '*hackbox') {
            try {
                const answer = await callMistral(query);
                if (answer)
                    return sock.sendMessage(chatId, { text: "*💻 Mr.Robot AI :* \n "+answer }, { quoted: message });

            } catch (e) {
                console.error('Mistral failed:', e.message);
                return sock.sendMessage(chatId, {
                    text: '❌ Mistral indisponible.'
                }, { quoted: message });
            }
        }

    } catch (err) {
        console.error('AI ERROR:', err.message);
        await sock.sendMessage(chatId, { text: '❌ Erreur IA, réessaie plus tard.' }, { quoted: message });
    }   
}


module.exports = { aiCommand, callGeminiOfficial, callOpenAI, callDeepSeek, callCerebras , callMistral , callGPT5Nano , callMetaAI};
