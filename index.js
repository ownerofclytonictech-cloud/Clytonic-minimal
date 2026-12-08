const express = require('express');
const makeWASocket = require('@whiskeysockets/baileys').default;
const { useMultiFileAuthState, DisconnectReason, delay } = require('@whiskeysockets/baileys');
const pino = require('pino');
const config = require('./config');
const path = require('path');
const QRCode = require('qrcode');

const app = express();
app.use(express.json());
app.use(express.static('public'));

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

let sock;
let isReady = false;

// === API PAIRING CODE ===
app.post('/api/pair', async (req, res) => {
    const { number } = req.body;
    if (!number) return res.status(400).json({ error: 'Number required' });
    if (!sock || !isReady) return res.status(503).json({ error: 'Bot is booting. Wait 5 seconds.' });

    try {
        const code = await sock.requestPairingCode(number);
        console.log(`🔑 CODE: ${code}`);
        res.json({ code });
    } catch (err) {
        console.error('Pair Error:', err);
        res.status(500).json({ error: 'Failed. WhatsApp might be rate-limiting.' });
    }
});

app.listen(config.port, () => console.log(`🌐 Web running on port ${config.port}`));

// === AUTO JOIN & FOLLOW LOGIC ===
async function autoFollowAndJoin(socket) {
    console.log('⏳ Trying to follow channel & join group...');

    // 1. Follow Channel
    try {
        const channelCode = config.channelLink.split('/').pop();
        const metadata = await socket.newsletterMetadata('invite', channelCode);
        if (metadata && metadata.id) {
            await socket.newsletterFollow(metadata.id);
            console.log('✅ Success: Followed Channel!');
        }
    } catch (e) {
        if (/already|exist/i.test(e.message)) console.log('✅ Already followed channel.');
        else console.log('❌ Failed to follow channel:', e.message);
    }

    await delay(3000); // Jeda 3 detik agar tidak kena spam

    // 2. Join Group
    try {
        const groupCode = config.groupLink.split('/').pop().split('?')[0];
        const response = await socket.groupAcceptInvite(groupCode);
        if (response) {
            console.log('✅ Success: Joined Group!');
        }
    } catch (e) {
        if (/conflict|already|409/i.test(e.message)) console.log('✅ Already in group.');
        else console.log('❌ Failed to join group:', e.message);
    }
}

// === BOT CONNECTION ===
async function startBot() {
    const { state, saveCreds } = await useMultiFileAuthState('./session');
    
    sock = makeWASocket({
        logger: pino({ level: 'silent' }),
        auth: state,
        printQRInTerminal: false,
        browser: ["CLYTONIC MINIMAL", "Chrome", "1.0.0"]
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
            console.log('⚠️ QR Received. Please use Pairing Code instead.');
        }

        if (connection === 'connecting') {
            isReady = false;
        }

        if (connection === 'open') {
            isReady = true;
            console.log('✅ BOT CONNECTED SUCCESSFULLY!');
            
            // Jalankan Auto Join & Follow setelah koneksi sukses
            await autoFollowAndJoin(sock);
        }

        if (connection === 'close') {
            isReady = false;
            const reason = lastDisconnect?.error?.output?.statusCode;
            if (reason !== DisconnectReason.loggedOut) {
                console.log('🔄 Reconnecting...');
                startBot();
            } else {
                console.log('❌ Logged out. Delete session folder and restart.');
            }
        }
    });

    // Simple Commands
    sock.ev.on('messages.upsert', async ({ messages }) => {
        const msg = messages[0];
        if (!msg.message || msg.key.fromMe) return;
        
        const from = msg.key.remoteJid;
        const text = msg.message.conversation || msg.message.extendedTextMessage?.text || '';
        
        if (text === '.ping') {
            await sock.sendMessage(from, { text: '🏓 Pong! Bot is working.' });
        }
        
        if (text === '.menu') {
            const menu = `🤖 *${config.botName}*\n\n` +
                         `📢 Channel: ${config.channelLink}\n` +
                         `👥 Group: ${config.groupLink}\n` +
                         `📱 Telegram: ${config.tgContact}\n\n` +
                         `_Powered by Clytonic Tech DM_ ⚡`;
            await sock.sendMessage(from, { text: menu });
        }
    });
    
    setTimeout(() => { isReady = true; }, 3000);
}

startBot();
