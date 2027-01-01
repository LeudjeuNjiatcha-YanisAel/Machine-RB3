const { clearBotMessages } = require('../lib/botMessages');

async function clearCommand(sock, chatId, message, autorise) {
    if (!autorise) {
        return sock.sendMessage(chatId, { text: '❌ Commande réservée au Owner / Sudo.' }, { quoted: message });
    }
    const bot = sock.user.id.split(':')[0];
    await sock.sendMessage(chatId, { react: { text: '🧹', key: message.key } });
    const { supprimes, echecs } = await clearBotMessages(sock, bot, chatId);

    // efface aussi la commande *clear elle-même quand elle vient de toi
    if (message.key.fromMe) {
        await sock.sendMessage(chatId, { delete: message.key }).catch(() => {});
    } else {
        await sock.sendMessage(chatId, { react: { text: echecs ? '⚠️' : '✅', key: message.key } });
    }
    console.log(`🧹 *clear : ${supprimes} message(s) supprimé(s), ${echecs} échec(s)`);
}

module.exports = clearCommand;
