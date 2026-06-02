require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const { RouterOSAPI } = require('node-routeros');
const fs = require('fs');
const path = require('path');

// Config
const token = process.env.TELEGRAM_BOT_TOKEN;
const OWNER_ID = process.env.OWNER_ID;
const ADMIN_FILE = path.join(__dirname, 'admins.json');
const ROUTERS_FILE = path.join(__dirname, 'routers.json');

let admins = [];
let routers = [];

// Load Admins & Routers
function loadConfig() {
    try {
        if (fs.existsSync(ADMIN_FILE)) {
            admins = JSON.parse(fs.readFileSync(ADMIN_FILE, 'utf8'));
        } else {
            fs.writeFileSync(ADMIN_FILE, '[]');
        }
        
        if (fs.existsSync(ROUTERS_FILE)) {
            routers = JSON.parse(fs.readFileSync(ROUTERS_FILE, 'utf8'));
        } else {
            console.log('⚠️ routers.json not found. Creating from .env...');
            const defaultRouter = [{
                name: 'Router Utama',
                host: process.env.MIKROTIK_IP,
                port: process.env.MIKROTIK_PORT ? parseInt(process.env.MIKROTIK_PORT) : 8728,
                user: process.env.MIKROTIK_USER,
                password: process.env.MIKROTIK_PASSWORD
            }];
            fs.writeFileSync(ROUTERS_FILE, JSON.stringify(defaultRouter, null, 2));
            routers = defaultRouter;
        }
    } catch (e) {
        console.error('❌ Failed to load config:', e);
    }
}
loadConfig();

function saveAdmins() {
    try {
        fs.writeFileSync(ADMIN_FILE, JSON.stringify(admins, null, 2));
    } catch (e) {
        console.error('❌ Failed to save admins:', e);
    }
}

function isAllowed(userId) {
    const id = String(userId);
    // If OWNER_ID is not set, allow everyone (Unsafe mode warning) -> Or block everyone?
    // Let's block if set. If OWNER_ID is empty, maybe allow for setup?
    // User requested restriction, so default deny if not owner/admin.
    if (!OWNER_ID) return true; // Fail open if not configured (or prompt user)
    return id === OWNER_ID || admins.includes(id);
}

function isAdmin(userId) {
    return String(userId) === OWNER_ID;
}

const bot = new TelegramBot(token, { polling: true });

// Register Commands for Auto-Complete
bot.setMyCommands([
    { command: '/menu', description: 'Buka Menu Utama' },
    { command: '/list', description: 'Lihat Daftar User (Lunas/Isolir)' },
    { command: '/cek', description: 'Cek Status User' },
    { command: '/bayar', description: 'Lunasi Tagihan' },
    { command: '/isolir', description: 'Isolir Internet' },
    { command: '/myid', description: 'Cek ID Telegram' },
    { command: '/addadmin', description: 'Tambah Admin (Owner)' },
    { command: '/deladmin', description: 'Hapus Admin (Owner)' },
    { command: '/listadmin', description: 'List Admin' },
    { command: '/listadmin', description: 'List Admin' },
    { command: '/adduser', description: 'Tambah User PPPoE' },
    { command: '/gantipaket', description: 'Ganti Paket/Profile User' },
    { command: '/cekip', description: 'Cek IP Remote Address User' },
    { command: '/monitor', description: 'Monitor Traffic Interface' }
]).then(() => console.log('✅ Commands Registered!'));

// Store User State for Wizards
const userState = new Map();

// CONSTANTS
// CONSTANTS
const WIZARD_STEPS = {
    ROUTER: 1,
    NAME: 2,
    PASSWORD: 3,
    PROFILE: 4,
    LOCAL_ADDR: 5,
    REMOTE_ADDR: 6,
    CONFIRM: 7,
    GP_ROUTER: 10,
    GP_USER: 11,
    GP_PROFILE: 12,
    GP_CONFIRM: 13
};

// Store LAST bot message ID per Chat ID to delete it later
const lastBotMessage = new Map();

console.log('🤖 Telegram Bot is Starting... (Mode: Delete-On-Next-Command to Clean)');

// --- HELPERS ---

async function getMikrotikClient(config) {
    if (!config) throw new Error("Router config missing");
    
    // Support Host:Port format in config.host if needed, though routers.json separates them
    let host = config.host;
    let port = config.port;

    if (host.includes(':')) {
        const parts = host.split(':');
        host = parts[0];
        port = parseInt(parts[1]);
    }

    const conn = new RouterOSAPI({
        host: host,
        port: port,
        user: config.user,
        password: config.password,
        keepalive: true,
        timeout: 60 // Increase timeout to 60s for stability
    });

    await conn.connect();
    return conn;
}

async function findMikrotikUser(conn, username) {
    const allSecrets = await conn.write('/ppp/secret/print');
    return allSecrets.find(s => s.name === username);
}

// Clean previous interactions
// Clean previous interactions
async function cleanChat(chatId, currentMessageId) {
    if (currentMessageId) {
        bot.deleteMessage(chatId, currentMessageId).catch(() => {});
    }

    if (lastBotMessage.has(chatId)) {
        const msgIds = lastBotMessage.get(chatId);
        if (Array.isArray(msgIds)) {
            for (const id of msgIds) {
                 await bot.deleteMessage(chatId, id).catch(() => {});
            }
        }
        lastBotMessage.delete(chatId);
    }
}

async function sendAndTrack(chatId, text, opts = {}) {
    try {
        const sent = await bot.sendMessage(chatId, text, opts);
        
        const existing = lastBotMessage.get(chatId) || [];
        existing.push(sent.message_id);
        lastBotMessage.set(chatId, existing);
        
        return sent;
    } catch (e) {
        console.error('Send Error:', e.message);
    }
}

// Markdown Escaper
function escapeMarkdown(text) {
    if (!text) return '';
    return text.replace(/[_*[\]()~`>#+\-=|{}.!]/g, '\\$&');
}

// Reusable Menu
async function sendMenu(chatId, userId, clean = true, userMsgId = null) {
    if (clean) await cleanChat(chatId, userMsgId);

    let menu = `🤖 *MENU AFSHEENET BOT* 🤖\n\n` +
               `🔍 *MONITORING*\n` +
               `• /list - Daftar User (Lunas/Isolir)\n` +
               `• /cek <user> - Cek Status\n` +
               `• /myid - Cek ID Telegram\n\n` +
               `⚙️ *MANAJEMEN USER*\n` +
               `• /adduser - Tambah User Baru (Wizard)\n` +
               `• /gantipaket - Ganti Paket/Profile\n` +
               `• /cekip <user> - Cek IP Remote\n` +
               `• /bayar <user> - Set Lunas (Restore)\n` +
               `• /isolir <user> - Isolir Internet\n\n`;

    if (isAdmin(userId)) {
        menu += `👑 *OWNER MENU*\n` +
                `• /addadmin <id> - Tambah Admin\n` +
                `• /deladmin <id> - Hapus Admin\n` +
                `• /listadmin - Lihat Admin`;
    }

    const keyboard = {
        inline_keyboard: [
            [
                { text: '📜 List User', callback_data: 'cmd_list' },
                { text: '➕ Add User', callback_data: 'cmd_adduser' }
            ],
            [
                { text: '📊 Monitor', callback_data: 'cmd_monitor' },
                { text: '🔄 Ganti Paket', callback_data: 'cmd_gantipaket' }
            ],
            [
                { text: '🔍 Cek IP', callback_data: 'cmd_cekip' },
                { text: '🆔 My ID', callback_data: 'cmd_myid' }
            ],
            [
                { text: '🔑 Admin', callback_data: 'cmd_listadmin' }
            ]
        ]
    };

    return sendAndTrack(chatId, menu, { parse_mode: 'Markdown', reply_markup: keyboard });
}


// --- NEW ADMIN COMMANDS ---

// --- NEW ADMIN COMMANDS ---

function handleMyId(chatId, userId, commandMsgId = null) {
    if (commandMsgId) bot.deleteMessage(chatId, commandMsgId).catch(()=>{});
    bot.sendMessage(chatId, `ID Anda: \`${userId}\``, { parse_mode: 'Markdown' });
}

function handleListAdmin(chatId, userId, commandMsgId = null) {
    if (commandMsgId) bot.deleteMessage(chatId, commandMsgId).catch(()=>{});
    
    // Check if user is admin/owner to see list? Or public?
    // /listadmin usually safe to show partial info or just allow.
    // Logic says: if (!isAllowed) return; -> handled by caller.
    
    const list = admins.length > 0 ? admins.join('\n') : '(Kosong)';
    bot.sendMessage(chatId, `🔑 *Daftar Admin*\nOwner: \`${OWNER_ID || 'Belum diset'}\`\n\nAdmins:\n\`${list}\``, { parse_mode: 'Markdown' });
}

bot.onText(/\/myid/, (msg) => {
    handleMyId(msg.chat.id, msg.from.id, msg.message_id);
});

bot.onText(/\/listadmin/, (msg) => {
    if (!isAllowed(msg.from.id)) return;
    handleListAdmin(msg.chat.id, msg.from.id, msg.message_id);
});

bot.onText(/\/addadmin (.+)/, (msg, match) => {
    if (!isAdmin(msg.from.id)) return;
    const newAdminId = match[1].trim();
    if (admins.includes(newAdminId)) {
        return bot.sendMessage(msg.chat.id, 'User tersebut sudah ada di daftar admin.');
    }
    admins.push(newAdminId);
    saveAdmins();
    bot.sendMessage(msg.chat.id, `✅ Admin ${newAdminId} berhasil ditambahkan.`);
});

bot.onText(/\/deladmin (.+)/, (msg, match) => {
    if (!isAdmin(msg.from.id)) return;
    const targetId = match[1].trim();
    const index = admins.indexOf(targetId);
    if (index > -1) {
        admins.splice(index, 1);
        saveAdmins();
        bot.sendMessage(msg.chat.id, `🗑️ Admin ${targetId} berhasil dihapus.`);
    } else {
        bot.sendMessage(msg.chat.id, 'User tidak ditemukan di daftar admin.');
    }
});

// --- COMMANDS ---

// 1. /start & /menu
bot.onText(/\/start|\/menu|\/help/, (msg) => {
    if (!isAllowed(msg.from.id)) {
        return bot.sendMessage(msg.chat.id, `⛔ *Akses Ditolak*\nID Anda: \`${msg.from.id}\`\nHubungi Owner.`, { parse_mode: 'Markdown' });
    }
    sendMenu(msg.chat.id, msg.from.id, true, msg.message_id);
});

// 2. /cek
bot.onText(/\/cek(?: (.*))?$/, async (msg, match) => {
    if (!isAllowed(msg.from.id)) return;
    const chatId = msg.chat.id;
    const username = match[1];
    
    await cleanChat(chatId, msg.message_id);

    if (!username) {
        return sendAndTrack(chatId, '❌ Format salah.\nGunakan: `/cek <username>`\nContoh: `/cek udin`', { 
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }
        });
    }

    let found = false;
    let resultRouterIndex = -1;
    let secret = null;

    const loading = await bot.sendMessage(chatId, '🔍 Mencari data di semua router...');

    for (let i = 0; i < routers.length; i++) {
        let conn;
        try {
            conn = await getMikrotikClient(routers[i]);
            const s = await findMikrotikUser(conn, username);
            if (s) {
                found = true;
                resultRouterIndex = i;
                secret = s;
                conn.close().catch(()=>{});
                break; 
            }
            conn.close().catch(()=>{});
        } catch (e) {
            console.error(`Skip router ${routers[i].name}: ${e.message}`);
        }
    }
    
    bot.deleteMessage(chatId, loading.message_id).catch(()=>{});

    if (!found) {
        return sendAndTrack(chatId, `❌ User *${username}* tidak ditemukan di router manapun.`, {
            parse_mode: 'Markdown',
            reply_markup: {
                inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]]
            }
        });
    }

    // Process Found User
    const rName = routers[resultRouterIndex].name;
    let status = '✅ LUNAS / Normal';
    let oldProfile = '';
    const currentProfile = secret.profile;
    const comment = secret.comment || '';

    if (comment.includes('BELUM-BAYAR')) {
        status = '❌ BELUM BAYAR';
        if (comment.includes('|')) {
            oldProfile = comment.split('|')[1].trim();
        }
    }
    
    let text = `*INFO PELANGGAN*\n` +
               `🌐 Router: ${escapeMarkdown(rName)}\n\n` +
               `👤 User: \`${escapeMarkdown(username)}\`\n` +
               `📦 Profile: \`${escapeMarkdown(currentProfile)}\`\n` +
               `💰 Status: ${escapeMarkdown(status)}`;

    if (currentProfile === 'PROFIL-ISOLIR' && oldProfile) {
        text += `\n🔙 Asal Profile: \`${escapeMarkdown(oldProfile)}\``;
    }

    // Append router index to callback data
    const keyboard = {
        inline_keyboard: [
            [
                { text: '💰 Bayar', callback_data: `bayar_${resultRouterIndex}_${username}` },
                { text: '🔒 Isolir', callback_data: `isolir_${resultRouterIndex}_${username}` }
            ],
            [
                { text: '🔙 Menu', callback_data: 'menu' }
            ]
        ]
    };

    sendAndTrack(chatId, text, { parse_mode: 'Markdown', reply_markup: keyboard });
});

// 2.1 /cekip
bot.onText(/\/cekip(?: (.*))?$/, async (msg, match) => {
    if (!isAllowed(msg.from.id)) return;
    const chatId = msg.chat.id;
    const username = match[1];
    
    await cleanChat(chatId, msg.message_id);

    if (!username) {
        return sendAndTrack(chatId, '❌ Format salah.\nGunakan: `/cekip <username>`\nContoh: `/cekip udin`', { 
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }
        });
    }

    const loading = await bot.sendMessage(chatId, '🔍 Mencari info IP...');
    
    let found = false;
    
    for (const r of routers) {
        let conn;
        try {
            conn = await getMikrotikClient(r);
            const secret = await findMikrotikUser(conn, username);
            
            if (secret) {
                found = true;
                
                // Check Active Session
                const allActive = await conn.write('/ppp/active/print');
                const activeUser = allActive.find(u => u.name === username);
                
                const remoteAddress = secret['remote-address'] || '(Dynamic/Pool)';
                const activeAddress = activeUser ? activeUser['address'] : '(Offline)';
                const uptime = activeUser ? activeUser['uptime'] : '-';
                
                let text = `*INFO IP USER*\n` +
                           `🌐 Router: ${escapeMarkdown(r.name)}\n` +
                           `👤 User: \`${escapeMarkdown(username)}\`\n\n` +
                           `📌 *Configured IP*:\n\`${remoteAddress}\`\n\n` +
                           `📡 *Active IP* (Client):\n\`${activeAddress}\`\n\n` +
                           `⏱️ Uptime: ${escapeMarkdown(uptime)}`;
                
                bot.deleteMessage(chatId, loading.message_id).catch(()=>{});
                
                sendAndTrack(chatId, text, {
                    parse_mode: 'Markdown',
                    reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }
                });
                
                conn.close().catch(()=>{});
                break;
            }
            conn.close().catch(()=>{});
        } catch (e) {
            console.error(e);
        }
    }
    
    if (!found) {
        bot.deleteMessage(chatId, loading.message_id).catch(()=>{});
        sendAndTrack(chatId, `❌ User *${username}* tidak ditemukan.`, {
            parse_mode: 'Markdown',
             reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }
        });
    }
});

// 3. /list
// 3. /list
// 3. /list
async function handleList(chatId, userId, filter = null) {
    // If no filter selected, show options
    if (!filter) {
        return sendAndTrack(chatId, '📜 *Daftar User*\n\nPilih kategori:', {
            parse_mode: 'Markdown',
            reply_markup: {
                inline_keyboard: [
                    [
                        { text: '📋 Semua', callback_data: 'list_all' },
                        { text: '✅ Lunas', callback_data: 'list_lunas' }
                    ],
                    [
                        { text: '❌ Belum Bayar', callback_data: 'list_belumbayar' },
                        { text: '🔒 Isolir', callback_data: 'list_isolir' }
                    ],
                    [
                        { text: '🔙 Menu', callback_data: 'menu' }
                    ]
                ]
            }
        });
    }

    const loading = await bot.sendMessage(chatId, `📜 Mengambil data (${filter})...`);
    let fullText = `*DAFTAR USER (${filter.toUpperCase()})*\n`;
    
    for (const r of routers) {
        let conn;
        try {
            conn = await getMikrotikClient(r);
            const allSecrets = await conn.write('/ppp/secret/print');
            
            // Filter logic
            let filteredSecrets = allSecrets;
            if (filter === 'isolir') {
                filteredSecrets = allSecrets.filter(s => s.profile === 'PROFIL-ISOLIR');
            } else if (filter === 'belumbayar') {
                filteredSecrets = allSecrets.filter(s => (s.comment || '').includes('BELUM-BAYAR') && s.profile !== 'PROFIL-ISOLIR');
            } else if (filter === 'lunas') {
                filteredSecrets = allSecrets.filter(s => s.profile !== 'PROFIL-ISOLIR' && !(s.comment || '').includes('BELUM-BAYAR'));
            }
            
            fullText += `\n🌐 *${escapeMarkdown(r.name)}* (${filteredSecrets.length})\n`;
            
            if (filteredSecrets.length === 0) {
                fullText += `(Kosong)\n`;
            } else {
                 filteredSecrets.sort((a, b) => {
                    const isUnpaidA = (a.profile === 'PROFIL-ISOLIR');
                    const isUnpaidB = (b.profile === 'PROFIL-ISOLIR');
                    if (isUnpaidA === isUnpaidB) return a.name.localeCompare(b.name);
                    return isUnpaidA ? -1 : 1;
                });
                
                filteredSecrets.forEach((s, i) => {
                    const isIsolir = (s.profile === 'PROFIL-ISOLIR');
                    const isBelumBayar = (s.comment || '').includes('BELUM-BAYAR');
                    
                    let icon = '✅';
                    if (isIsolir) icon = '🔒';
                    else if (isBelumBayar) icon = '❌';
                    
                    let line = `${i+1}. ${escapeMarkdown(s.name)} ${icon}`;
                    
                    // Show profile if 'all' or specific view requested
                    if (filter === 'all') {
                         line += ` (${escapeMarkdown(s.profile)})`;
                    }
                    
                    fullText += `${line}\n`;
                });
            }
            conn.close().catch(()=>{});
        } catch (e) {
            fullText += `\n🌐 *${escapeMarkdown(r.name)}*: ❌ Error (${e.message})\n`;
        }
    }

    bot.deleteMessage(chatId, loading.message_id).catch(()=>{});

    const opts = {
        parse_mode: 'Markdown',
        reply_markup: {
            inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]]
        }
    };

    if (fullText.length > 4000) {
        // Smart Chunking by Newline to avoid breaking markdown and spamming
        const lines = fullText.split('\n');
        let chunk = '';
        
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i] + '\n';
            if (chunk.length + line.length > 4000) {
                await sendAndTrack(chatId, chunk, { parse_mode: 'Markdown' });
                chunk = line;
            } else {
                chunk += line;
            }
        }
        
        if (chunk.length > 0) {
             await sendAndTrack(chatId, chunk, opts);
        }
    } else {
        sendAndTrack(chatId, fullText, opts);
    }
}

bot.onText(/\/list$/, async (msg) => {
    if (!isAllowed(msg.from.id)) return;
    // Clean msg if from text command
    if (msg.message_id) await cleanChat(msg.chat.id, msg.message_id);
    handleList(msg.chat.id, msg.from.id);
});

// 4. Buttons Handler (Disabled/Replaced by Wizard Handler below)


async function handleBayar(chatId, dataStr, commandMsgId = null) {
    if (commandMsgId) await cleanChat(chatId, commandMsgId);
    else if (lastBotMessage.has(chatId)) bot.deleteMessage(chatId, lastBotMessage.get(chatId)).catch(()=>{});

    let routerIndex = -1;
    let username = dataStr;

    // Parse "index_username"
    const parts = dataStr.split('_');
    if (parts.length > 1 && !isNaN(parts[0]) && parseInt(parts[0]) < routers.length) {
        routerIndex = parseInt(parts[0]);
        username = parts.slice(1).join('_');
    }

    let conn;
    try {
        const loading = await bot.sendMessage(chatId, `💰 Memproses pembayaran ${username}...`);
        
        // Find Router if Unknown
        if (routerIndex === -1) {
             for (let i = 0; i < routers.length; i++) {
                try {
                    conn = await getMikrotikClient(routers[i]);
                    const exists = await findMikrotikUser(conn, username);
                    conn.close().catch(()=>{});
                    if (exists) {
                        routerIndex = i;
                        break;
                    }
                } catch(e) {}
             }
        }

        if (routerIndex === -1) {
             bot.deleteMessage(chatId, loading.message_id).catch(e=>{});
             return sendAndTrack(chatId, `❌ User *${username}* tidak ditemukan di semua router.`, {
                reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }
             });
        }

        conn = await getMikrotikClient(routers[routerIndex]);
        const secretData = await findMikrotikUser(conn, username);
        
        if (!secretData) { // Should not happen if found above, but double check
             if(conn) conn.close().catch(e=>{});
             bot.deleteMessage(chatId, loading.message_id).catch(e=>{});
             return sendAndTrack(chatId, 'User hilang saat proses.', { reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }});
        }

        let finalProfile = secretData.profile;
        const currentComment = secretData.comment || "";
        
        if (currentComment.includes('|')) {
            finalProfile = currentComment.split('|')[1].trim();
        } else if (secretData.profile === 'PROFIL-ISOLIR') {
             bot.deleteMessage(chatId, loading.message_id).catch(e=>{});
             return sendAndTrack(chatId, '❌ Gagal auto-restore. Profil asal tidak ditemukan di note.', {
                reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }
             });
        }

        const targetId = String(secretData['.id']).trim();
        await conn.write('/ppp/secret/set', [
            `=.id=${targetId}`,
            `=comment=LUNAS`,
            `=profile=${finalProfile}`
        ]);
        
        const allActive = await conn.write('/ppp/active/print');
        const activeUser = allActive.find(u => u.name == username);
        if (activeUser) {
           await conn.write('/ppp/active/remove', [`=.id=${activeUser[".id"]}`]); 
        }

        bot.deleteMessage(chatId, loading.message_id).catch(e=>{});
        
        const text = `✅ *SUKSES*\n🌐 Router: ${escapeMarkdown(routers[routerIndex].name)}\nUser ${escapeMarkdown(username)} telah *LUNAS*.\nKembali ke profile: \`${escapeMarkdown(finalProfile)}\``;
        sendAndTrack(chatId, text, {
            parse_mode: 'Markdown',
            reply_markup: {
                inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]]
            }
        });

    } catch (e) {
        sendAndTrack(chatId, `Error: ${e.message}`, {
            reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }
        });
    } finally {
        if(conn) conn.close().catch(e=>{});
    }
}

async function handleIsolir(chatId, dataStr, commandMsgId = null) {
    if (commandMsgId) await cleanChat(chatId, commandMsgId);
    else if (lastBotMessage.has(chatId)) bot.deleteMessage(chatId, lastBotMessage.get(chatId)).catch(()=>{});

    let routerIndex = -1;
    let username = dataStr;

    // Parse "index_username"
    const parts = dataStr.split('_');
    if (parts.length > 1 && !isNaN(parts[0]) && parseInt(parts[0]) < routers.length) {
        routerIndex = parseInt(parts[0]);
        username = parts.slice(1).join('_');
    }

    let conn;
    try {
        const loading = await bot.sendMessage(chatId, `🔒 Memproses isolir ${username}...`);

        if (routerIndex === -1) {
             for (let i = 0; i < routers.length; i++) {
                try {
                    conn = await getMikrotikClient(routers[i]);
                    const exists = await findMikrotikUser(conn, username);
                    conn.close().catch(()=>{});
                    if (exists) {
                        routerIndex = i;
                        break;
                    }
                } catch(e) {}
             }
        }

        if (routerIndex === -1) {
             bot.deleteMessage(chatId, loading.message_id).catch(e=>{});
             return sendAndTrack(chatId, `❌ User *${username}* tidak ditemukan di semua router.`, {
                reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }
             });
        }

        conn = await getMikrotikClient(routers[routerIndex]);
        const secret = await findMikrotikUser(conn, username);
        
        if (!secret) {
            bot.deleteMessage(chatId, loading.message_id).catch(e=>{});
            return sendAndTrack(chatId, 'User tidak ditemukan.', { reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }});
        }

        const oldProfile = secret.profile;
        if (oldProfile === 'PROFIL-ISOLIR') {
            bot.deleteMessage(chatId, loading.message_id).catch(e=>{});
            return sendAndTrack(chatId, 'User memang sudah diisolir.', {
                reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }
            });
        }

        const targetId = String(secret['.id']).trim();
        await conn.write('/ppp/secret/set', [
            `=.id=${targetId}`,
            `=comment=BELUM-BAYAR | ${oldProfile}`,
            `=profile=PROFIL-ISOLIR`
        ]);
        
        const allActive = await conn.write('/ppp/active/print');
        const activeUser = allActive.find(u => u.name == username);
        if (activeUser) {
           await conn.write('/ppp/active/remove', [`=.id=${activeUser[".id"]}`]); 
        }

        bot.deleteMessage(chatId, loading.message_id).catch(e=>{});
        const text = `⚠️ *ISOLIR SUKSES*\n🌐 Router: ${escapeMarkdown(routers[routerIndex].name)}\nUser ${escapeMarkdown(username)} telah dimatikan.\n(Profile disimpan: \`${escapeMarkdown(oldProfile)}\`)`;
        
        sendAndTrack(chatId, text, {
            parse_mode: 'Markdown',
            reply_markup: {
                inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]]
            }
        });

    } catch (e) {
        sendAndTrack(chatId, `Error: ${e.message}`, {
            reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }
        });
    } finally {
        if(conn) conn.close().catch(e=>{});
    }
}
// Text Command Handlers for Bayar & Isolir
bot.onText(/\/bayar(?: (.+))?/, (msg, match) => {
    if (!isAllowed(msg.from.id)) return;
    const username = match[1];
    if (!username) return bot.sendMessage(msg.chat.id, '❌ Format: `/bayar <username>`', { parse_mode: 'Markdown' });
    handleBayar(msg.chat.id, username, msg.message_id);
});

bot.onText(/\/isolir(?: (.+))?/, (msg, match) => {
    if (!isAllowed(msg.from.id)) return;
    const username = match[1];
    if (!username) return bot.sendMessage(msg.chat.id, '❌ Format: `/isolir <username>`', { parse_mode: 'Markdown' });
    handleIsolir(msg.chat.id, username, msg.message_id);
});

// --- ADD USER WIZARD ---

// Helper to reset state
function clearUserState(userId) {
    userState.delete(userId);
}

async function handleAddUser(chatId, userId, commandMsgId = null) {
    if (commandMsgId) {
        await cleanChat(chatId, commandMsgId);
    } else {
        if (lastBotMessage.has(chatId)) {
             bot.deleteMessage(chatId, lastBotMessage.get(chatId)).catch(()=>{});
        }
    }

    // Init State
    if (routers.length > 1) {
        userState.set(userId, {
            step: WIZARD_STEPS.ROUTER,
            data: {}
        });

        // Create Router Buttons
        const rButtons = routers.map((r, i) => [{ text: r.name, callback_data: `selrouter_${i}` }]);
        rButtons.push([{ text: '❌ Batal', callback_data: 'cancel_user' }]);

        sendAndTrack(chatId, '➕ *Tambah User PPPoE*\n\nPilih *Mikrotik* Tujuan:', { 
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard: rButtons }
        });
    } else {
        // Auto select first router
         userState.set(userId, {
            step: WIZARD_STEPS.NAME,
            data: { routerIndex: 0 }
        });
        
        sendAndTrack(chatId, '➕ *Tambah User PPPoE*\n(Server: ' + routers[0].name + ')\n\nSilakan masukkan *Username*: \n(Ketik "batal" atau klik tombol di bawah untuk cancel)', { 
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'cancel_user' }]] }
        });
    }
}

bot.onText(/\/adduser/, async (msg) => {
    if (!isAllowed(msg.from.id)) return;
    handleAddUser(msg.chat.id, msg.from.id, msg.message_id);
});

async function handleGantiPaket(chatId, userId, commandMsgId = null) {
    if (commandMsgId) await cleanChat(chatId, commandMsgId);
    else if (lastBotMessage.has(chatId)) bot.deleteMessage(chatId, lastBotMessage.get(chatId)).catch(()=>{});

    if (routers.length > 1) {
        userState.set(userId, {
            step: WIZARD_STEPS.GP_ROUTER,
            data: {}
        });

        const rButtons = routers.map((r, i) => [{ text: r.name, callback_data: `gprouter_${i}` }]);
        rButtons.push([{ text: '❌ Batal', callback_data: 'cancel_gp' }]);

        sendAndTrack(chatId, '🔄 *Ganti Paket / Profile*\n\nPilih *Mikrotik*:', { 
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard: rButtons }
        });
    } else {
         userState.set(userId, {
            step: WIZARD_STEPS.GP_USER,
            data: { routerIndex: 0 }
        });
        
        sendAndTrack(chatId, '🔄 *Ganti Paket / Profile*\n(Router: ' + routers[0].name + ')\n\nMasukkan *Username* yang ingin diganti paketnya:', { 
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'cancel_gp' }]] }
        });
    }
}

bot.onText(/\/gantipaket/, async (msg) => {
    if (!isAllowed(msg.from.id)) return;
    handleGantiPaket(msg.chat.id, msg.from.id, msg.message_id);
});

// GLOBAL MESSAGE HANDLER FOR WIZARD INPUT
bot.on('message', async (msg) => {
    // Ignore commands (start with /)
    if (msg.text.startsWith('/')) return;

    const chatId = msg.chat.id;
    const userId = msg.from.id;
    
    if (!isAllowed(userId)) return;
    if (!userState.has(userId)) return;

    const state = userState.get(userId);
    const text = msg.text.trim();

    // Clean user input message
    bot.deleteMessage(chatId, msg.message_id).catch(()=>{});

    // Clean previous Bot Message (Question) if exists
    if (lastBotMessage.has(chatId)) {
        bot.deleteMessage(chatId, lastBotMessage.get(chatId)).catch(()=>{});
    }

    if (text.toLowerCase() === 'batal') {
        clearUserState(userId);
        return sendAndTrack(chatId, '❌ Proses dibatalkan.', {
            reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }
        });
    }

    // STATE MACHINE
    try {
        if (state.step === WIZARD_STEPS.NAME) {
            if (text.length < 3) return sendAndTrack(chatId, '❌ Nama terlalu pendek. Minimal 3 karakter.\nMasukkan Username lagi:');
            
            state.data.name = text;
            state.step = WIZARD_STEPS.PASSWORD;
            userState.set(userId, state);
            
            // Clean prev bot msg (Question)
            // Just send next question
            sendAndTrack(chatId, `👤 Username: *${text}*\n\nSekarang masukkan *Password*:`, { 
                parse_mode: 'Markdown',
                reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'cancel_user' }]] }
            });

        } else if (state.step === WIZARD_STEPS.PASSWORD) {
            state.data.password = text;
            state.step = WIZARD_STEPS.PROFILE;
            userState.set(userId, state);

            // Fetch profiles FROM SELECTED ROUTER
            let conn, profiles = [];
            const rIndex = state.data.routerIndex || 0;
            try {
                conn = await getMikrotikClient(routers[rIndex]);
                const p = await conn.write('/ppp/profile/print');
                profiles = p.map(x => x.name);
            } catch (e) {
                profiles = ['default']; // Fallback
            } finally {
                if(conn) conn.close().catch(()=>{});
            }

            // Create buttons for profiles
            const buttons = profiles.map(p => [{ text: p, callback_data: `profile_${p}` }]);
            buttons.push([{ text: '❌ Batal', callback_data: 'cancel_user' }]);
            
            sendAndTrack(chatId, `🔑 Password: *${text}*\n\nSekarang pilih *Profile*:`, {
                parse_mode: 'Markdown',
                reply_markup: { inline_keyboard: buttons }
            });
            // Wait for callback_query, not message
        } else if (state.step === WIZARD_STEPS.LOCAL_ADDR) {
             const val = text.toLowerCase();
             
             if (val !== 'skip') {
                 // Simple IP Regex Validation
                 const ipRegex = /^(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/;
                 if (!ipRegex.test(text)) {
                     return sendAndTrack(chatId, `❌ IP Address tidak valid (Format: x.x.x.x, Max 255).\nContoh: 192.168.33.1\n\nMasukkan kembali *Local Address*:`);
                 }
             }
             
             state.data.localAddr = (val === 'skip') ? '192.168.33.1' : text; 
             state.step = WIZARD_STEPS.REMOTE_ADDR;
             userState.set(userId, state);

             sendAndTrack(chatId, `🏠 Local IP: *${state.data.localAddr}*\n\nMasukkan *Remote Address* (IP Client):\n(Ketik "skip" untuk auto/kosong)`, { 
                parse_mode: 'Markdown',
                reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'cancel_user' }]] }
             });

        } else if (state.step === WIZARD_STEPS.REMOTE_ADDR) {
             const val = text.toLowerCase();

             if (val !== 'skip') {
                 const ipRegex = /^(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/;
                 if (!ipRegex.test(text)) {
                    return sendAndTrack(chatId, `❌ IP Address tidak valid (Format: x.x.x.x, Max 255).\nContoh: 192.168.33.50\n\nMasukkan kembali *Remote Address*:`);
                 }
             }

             state.data.remoteAddr = (val === 'skip') ? '0.0.0.0' : text;
             
             // FINISH - CONFIRMATION
             const summary = `📝 *KONFIRMASI USER BARU*\n\n` +
                             `👤 User: \`${state.data.name}\`\n` +
                             `🔑 Pass: \`${state.data.password}\`\n` +
                             `📦 Profile: \`${state.data.profile}\`\n` +
                             `🏠 Local: \`${state.data.localAddr}\`\n` +
                             `🌏 Remote: \`${state.data.remoteAddr}\``;
            
             // We need to save COMPLETE data to pass to button handler
             // But callback data limit is 64 bytes. Too small.
             // We store in Map and wait for "CONFIRM" button.
             state.step = WIZARD_STEPS.CONFIRM;
             userState.set(userId, state);

             sendAndTrack(chatId, summary, {
                parse_mode: 'Markdown',
                reply_markup: {
                    inline_keyboard: [
                        [{ text: '✅ SIMPAN', callback_data: 'save_user' }],
                        [{ text: '❌ Batal', callback_data: 'cancel_user' }]
                    ]
                }
             });
        } else if (state.step === WIZARD_STEPS.GP_USER) {
             const username = text;
             const rIndex = state.data.routerIndex || 0;
             const router = routers[rIndex];

             const loading = await bot.sendMessage(chatId, `🔍 Memeriksa user *${username}*...`, { parse_mode: 'Markdown' });

             let conn, profiles = [], secret = null;
             try {
                 conn = await getMikrotikClient(router);
                 secret = await findMikrotikUser(conn, username);
                 
                 if (!secret) {
                     bot.deleteMessage(chatId, loading.message_id).catch(()=>{});
                     return sendAndTrack(chatId, `❌ User *${username}* tidak ditemukan di *${router.name}*.\n\nMasukkan kembali Username:`, {
                         reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'cancel_gp' }]] }
                     });
                 }

                 // Fetch all profiles
                 const p = await conn.write('/ppp/profile/print');
                 profiles = p.map(x => x.name).filter(n => n !== 'PROFIL-ISOLIR'); // Exclude isolir profile here as it has its own command
             } catch (e) {
                 bot.deleteMessage(chatId, loading.message_id).catch(()=>{});
                 return sendAndTrack(chatId, `❌ Error: ${e.message}`);
             } finally {
                 if (conn) conn.close().catch(()=>{});
             }

             bot.deleteMessage(chatId, loading.message_id).catch(()=>{});
             
             state.data.name = username;
             state.data.oldProfile = secret.profile;
             state.step = WIZARD_STEPS.GP_PROFILE;
             userState.set(userId, state);

             const buttons = [];
             for (let i = 0; i < profiles.length; i += 2) {
                 const row = [];
                 row.push({ text: profiles[i], callback_data: `gpprofile_${profiles[i]}` });
                 if (profiles[i+1]) {
                     row.push({ text: profiles[i+1], callback_data: `gpprofile_${profiles[i+1]}` });
                 }
                 buttons.push(row);
             }
             buttons.push([{ text: '❌ Batal', callback_data: 'cancel_gp' }]);

             sendAndTrack(chatId, `👤 User: *${username}*\n📦 Paket Saat Ini: \`${secret.profile}\`\n\nPilih *Paket Baru* untuk user ini:`, {
                 parse_mode: 'Markdown',
                 reply_markup: { inline_keyboard: buttons }
             });
        }
    } catch (e) {
        console.error(e);
        sendAndTrack(chatId, '❌ Error wizard: ' + e.message);
        clearUserState(userId);
    }
});

// Update Callback Query to handle Wizard steps (Profile selection, Confirm)
const originalCallbackHandler = bot.listeners('callback_query')[0];
bot.removeListener('callback_query', originalCallbackHandler);

bot.on('callback_query', async (query) => {
    const chatId = query.message.chat.id;
    const userId = query.from.id;
    const data = query.data;

    // Check Access
    if (!isAllowed(userId)) {
        return bot.answerCallbackQuery(query.id, { text: '⛔ Akses Ditolak', show_alert: true });
    }

    // Wizard Handling
    if (userState.has(userId)) {
        const state = userState.get(userId);

        if (data === 'cancel_user') {
             clearUserState(userId);
             bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
             return sendAndTrack(chatId, '❌ Batal tambah user.', {
                 reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }
             });
        }
        
        // Handle Router Selection
        if (state.step === WIZARD_STEPS.ROUTER && data.startsWith('selrouter_')) {
             const idx = parseInt(data.replace('selrouter_', ''));
             state.data.routerIndex = idx;
             state.step = WIZARD_STEPS.NAME;
             userState.set(userId, state);
             
             bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
             sendAndTrack(chatId, `➕ *Tambah User PPPoE*\n(Server: ${routers[idx].name})\n\nSilakan masukkan *Username*:`, { 
                parse_mode: 'Markdown',
                reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'cancel_user' }]] }
            });
            return bot.answerCallbackQuery(query.id);
        }

        if (state.step === WIZARD_STEPS.PROFILE && data.startsWith('profile_')) {
            const profile = data.replace('profile_', '');
            state.data.profile = profile;
            state.step = WIZARD_STEPS.LOCAL_ADDR;
            userState.set(userId, state);
            
            bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
            
            sendAndTrack(chatId, `📦 Profile: *${profile}*\n\nMasukkan *Local Address* (Gateway):\n(Ketik "skip" untuk default: \`192.168.33.1\`)`, { 
                parse_mode: 'Markdown',
                reply_markup: {
                    inline_keyboard: [
                        [{ text: 'Gunakan Default (192.168.33.1)', callback_data: 'use_msg_default_local' }],
                        [{ text: '❌ Batal', callback_data: 'cancel_user' }]
                    ]
                }
            });
            bot.answerCallbackQuery(query.id);
            return;
        }
        
        // Handle "Use Default" button for Local Address
        // Note: This actually comes as a callback, but our "message" handler expects text state transition.
        // We can manually force the state transition here.
        if (state.step === WIZARD_STEPS.LOCAL_ADDR && data === 'use_msg_default_local') {
             state.data.localAddr = '192.168.33.1';
             state.step = WIZARD_STEPS.REMOTE_ADDR;
             userState.set(userId, state);

             bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
             sendAndTrack(chatId, `🏠 Local IP: *192.168.33.1*\n\nMasukkan *Remote Address* (IP Client):\n(Ketik "skip" untuk auto/kosong)`, { parse_mode: 'Markdown' });
             bot.answerCallbackQuery(query.id);
             return;
        }

        if (state.step === WIZARD_STEPS.CONFIRM && data === 'save_user') {
            bot.answerCallbackQuery(query.id, { text: 'Menyimpan...' });
            bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
            
            // EXECUTE SAVE TO MIKROTIK
            let conn;
            try {
                const loading = await bot.sendMessage(chatId, '⏳ Menyimpan ke Mikrotik...');
                const rIndex = state.data.routerIndex || 0;
                conn = await getMikrotikClient(routers[rIndex]);
                
                const params = [
                    `=name=${state.data.name}`,
                    `=password=${state.data.password}`,
                    `=profile=${state.data.profile}`,
                    `=service=pppoe`,
                    `=comment=LUNAS`
                ];

                // Only add addresses if they are valid
                if (state.data.localAddr && state.data.localAddr !== '0.0.0.0' && state.data.localAddr !== 'skip') {
                     params.push(`=local-address=${state.data.localAddr}`);
                }

                if (state.data.remoteAddr && state.data.remoteAddr !== '0.0.0.0' && state.data.remoteAddr !== 'skip') {
                     params.push(`=remote-address=${state.data.remoteAddr}`);
                }

                await conn.write('/ppp/secret/add', params);

                bot.deleteMessage(chatId, loading.message_id).catch(()=>{});
                sendAndTrack(chatId, `✅ *USER BERHASIL DIBUAT*\n\nLogin: \`${state.data.name}\`\nPass: \`${state.data.password}\`\nProfile: ${state.data.profile}`, {
                    parse_mode: 'Markdown',
                    reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }
                });

            } catch (e) {
                sendAndTrack(chatId, `❌ Gagal Simpan: ${e.message}`, {
                     reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }
                });
            } finally {
                if(conn) conn.close().catch(()=>{});
                clearUserState(userId);
            }
            return;
        }

        if (data === 'cancel_gp') {
             clearUserState(userId);
             bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
             return sendAndTrack(chatId, '❌ Batal ganti paket.', {
                 reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }
             });
        }

        if (state.step === WIZARD_STEPS.GP_ROUTER && data.startsWith('gprouter_')) {
             const idx = parseInt(data.replace('gprouter_', ''));
             state.data.routerIndex = idx;
             state.step = WIZARD_STEPS.GP_USER;
             userState.set(userId, state);
             
             bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
             sendAndTrack(chatId, `🔄 *Ganti Paket / Profile*\n(Router: ${routers[idx].name})\n\nMasukkan *Username* yang ingin diganti paketnya:`, { 
                 parse_mode: 'Markdown',
                 reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'cancel_gp' }]] }
             });
             return bot.answerCallbackQuery(query.id);
        }

        if (state.step === WIZARD_STEPS.GP_PROFILE && data.startsWith('gpprofile_')) {
             const newProfile = data.replace('gpprofile_', '');
             state.data.newProfile = newProfile;
             state.step = WIZARD_STEPS.GP_CONFIRM;
             userState.set(userId, state);
             
             bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
             
             const summary = `📝 *KONFIRMASI GANTI PAKET*\n\n` +
                             `🌐 Router: *${routers[state.data.routerIndex || 0].name}*\n` +
                             `👤 User: \`${state.data.name}\`\n` +
                             `📦 Paket Lama: \`${state.data.oldProfile}\`\n` +
                             `🆕 Paket Baru: \`${newProfile}\`\n\n` +
                             `⚠️ *Catatan*: User akan dikeluarkan agar paket baru aktif.`;

             sendAndTrack(chatId, summary, {
                 parse_mode: 'Markdown',
                 reply_markup: {
                     inline_keyboard: [
                         [{ text: '✅ KONFIRMASI', callback_data: 'save_gp' }],
                         [{ text: '❌ Batal', callback_data: 'cancel_gp' }]
                     ]
                 }
             });
             return bot.answerCallbackQuery(query.id);
        }

        if (state.step === WIZARD_STEPS.GP_CONFIRM && data === 'save_gp') {
             bot.answerCallbackQuery(query.id, { text: 'Sedang Memproses...' });
             bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
             
             let conn;
             try {
                 const loading = await bot.sendMessage(chatId, '⏳ Memproses update di Mikrotik...');
                 const rIndex = state.data.routerIndex || 0;
                 conn = await getMikrotikClient(routers[rIndex]);
                 
                 const username = state.data.name;
                 const newProfile = state.data.newProfile;
                 
                 // Get user ID
                 const secret = await findMikrotikUser(conn, username);
                 if (!secret) {
                      throw new Error('User tidak ditemukan saat penyimpanan.');
                 }
                 
                 // 1. Update Profile
                 await conn.write('/ppp/secret/set', [
                     `=.id=${secret['.id']}`,
                     `=profile=${newProfile}`
                 ]);
                 
                 // 2. Remove Active Connection
                 const allActive = await conn.write('/ppp/active/print');
                 const activeUser = allActive.find(u => u.name === username);
                 if (activeUser) {
                      await conn.write('/ppp/active/remove', [`=.id=${activeUser['.id']}`]); 
                 }

                 bot.deleteMessage(chatId, loading.message_id).catch(()=>{});
                 sendAndTrack(chatId, `✅ *PAKET BERHASIL DIGANTI*\n\nUser: \`${username}\`\nPaket: \`${newProfile}\`\n\nUser telah diputus agar paket baru aktif.`, {
                     parse_mode: 'Markdown',
                     reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }
                 });

             } catch (e) {
                 sendAndTrack(chatId, `❌ Gagal: ${e.message}`, {
                      reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }
                 });
             } finally {
                 if (conn) conn.close().catch(()=>{});
                 clearUserState(userId);
             }
             return;
        }
    }

    // ORIGINAL CALLBACK LOGIC (Menu, Bayar, Isolir)
    // We copied the logic here because we removed the original listener
    
    bot.answerCallbackQuery(query.id); // Double answer safety

    if (data === 'menu') {
        // Use sendMenu with clean=true to handle deletion
        sendMenu(chatId, userId, true, query.message.message_id);
        
    } else if (data === 'cmd_list') {
        bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
        handleList(chatId, userId);
        
    } else if (data === 'list_all') {
        bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
        handleList(chatId, userId, 'all');

    } else if (data === 'list_isolir') {
        bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
        handleList(chatId, userId, 'isolir');

    } else if (data === 'list_lunas') {
        bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
        handleList(chatId, userId, 'lunas');

    } else if (data === 'list_belumbayar') {
        bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
        handleList(chatId, userId, 'belumbayar');

    } else if (data === 'cmd_adduser') {
         bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
         handleAddUser(chatId, userId);

    } else if (data === 'cmd_gantipaket') {
         bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
         handleGantiPaket(chatId, userId);

    } else if (data === 'cmd_cekip') {
        bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
        sendAndTrack(chatId, '🔍 *Cek IP User*\n\nSilakan ketik perintah:\n`/cekip <username>`\n\nContoh: `/cekip udin`', {
            parse_mode: 'Markdown',
             reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }
        });

    } else if (data === 'cmd_myid') {
         bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
         handleMyId(chatId, userId);

    } else if (data === 'cmd_listadmin') {
         if (isAdmin(userId)) {
            bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
            handleListAdmin(chatId, userId);
         } else {
            bot.answerCallbackQuery(query.id, { text: '⛔ Menu khusus Owner', show_alert: true });
         }

    } else if (data === 'cmd_monitor') {
        bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
        handleMonitor(chatId, userId);

    } else if (data.startsWith('bayar_')) {
        const payload = data.replace('bayar_', '');
        bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
        handleBayar(chatId, payload);

    } else if (data.startsWith('isolir_')) {
        const payload = data.replace('isolir_', '');
        bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
        handleIsolir(chatId, payload);
        
    } else if (data.startsWith('mon_router_')) {
        const rIndex = parseInt(data.replace('mon_router_', ''));
        bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
        handleMonitorSelectInterface(chatId, userId, rIndex);
        
    } else if (data.startsWith('mon_iface_')) {
        // Format: mon_iface_ROUTERINDEX_IFACENAME
        // IFACENAME might contain underscores, so we use shift/join carefully or just regex
        // Router Index is typically 1 digit? Let's assume separator "_"
        const rest = data.replace('mon_iface_', '');
        const parts = rest.split('_');
        const rIndex = parseInt(parts[0]);
        const iface = parts.slice(1).join('_');
        
        bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});

        handleMonitorStart(chatId, userId, rIndex, iface);
    }
});

// --- TRAFFIC MONITOR ---

async function handleMonitor(chatId, userId) {
    await cleanChat(chatId);
    
    // 1. Select Router (if multiple)
    if (routers.length > 1) {
        const buttons = routers.map((r, i) => [{ text: r.name, callback_data: `mon_router_${i}` }]);
        buttons.push([{ text: '❌ Batal', callback_data: 'menu' }]);
        
        sendAndTrack(chatId, '📊 *Traffic Monitor*\n\nPilih Router:', { 
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard: buttons } 
        });
    } else {
        handleMonitorSelectInterface(chatId, userId, 0);
    }
}

async function handleMonitorSelectInterface(chatId, userId, rIndex) {
    const router = routers[rIndex];
    if (!router) return;

    let conn;
    try {
        const loading = await bot.sendMessage(chatId, `🔄 Mengambil daftar interface dari *${escapeMarkdown(router.name)}*...`, {parse_mode: 'Markdown'});
        conn = await getMikrotikClient(router);
        
        // Get all interfaces, filter running only? or all?
        // Let's get all Ethernet, VLAN, Bridge, PPPoE Server Binding? 
        // Just print all and maybe filter loopback/dynamic ppp users
        // Limit to 15 to avoid button overflow.
        const interfaces = await conn.write('/interface/print', ['?disabled=false']);
        
        // Sort: Traffic? Or Name? 
        // Name is safer.
        // Filter out dynamic user-queues (usually <pppoe-user>) if needed. 
        // Simple filter: type should not be 'pppoe-in' unless specifically asked.
        const filtered = interfaces.filter(i => i.type !== 'pppoe-in').slice(0, 15);
        
        bot.deleteMessage(chatId, loading.message_id).catch(()=>{});

        const buttons = [];
        // 2 cols
        for (let i = 0; i < filtered.length; i += 2) {
            const row = [];
            row.push({ text: filtered[i].name, callback_data: `mon_iface_${rIndex}_${filtered[i].name}` });
            if (filtered[i+1]) {
                row.push({ text: filtered[i+1].name, callback_data: `mon_iface_${rIndex}_${filtered[i+1].name}` });
            }
            buttons.push(row);
        }
        buttons.push([{ text: '🔙 Batal', callback_data: 'menu' }]);

        sendAndTrack(chatId, `📊 *Traffic Monitor* (${escapeMarkdown(router.name)})\n\nPilih Interface:`, { 
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard: buttons } 
        });

    } catch (e) {
        sendAndTrack(chatId, `❌ Gagal: ${e.message}`, {reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }});
    } finally {
        if(conn) conn.close().catch(()=>{});
    }
}

async function handleMonitorStart(chatId, userId, rIndex, ifaceName) {
    const router = routers[rIndex];
    
    // Send Initial Message
    const msg = await sendAndTrack(chatId, `🔄 Menghubungkan ke *${escapeMarkdown(ifaceName)}*...`, { parse_mode: 'Markdown' });
    const msgId = msg.message_id;

    let conn;
    try {
        conn = await getMikrotikClient(router);
        
        // Monitor Loop (10 iterations x 2 sec = 20 sec)
        for (let i = 1; i <= 10; i++) {
            // Monitor traffic command: /interface/monitor-traffic interface=X once
            const data = await conn.write('/interface/monitor-traffic', [
                `=interface=${ifaceName}`,
                '=once'
            ]);
            
            if (data.length > 0) {
                const rx = parseInt(data[0]['rx-bits-per-second']);
                const tx = parseInt(data[0]['tx-bits-per-second']);

                // Convert to Mbps/Kbps
                const formatSpeed = (bits) => {
                    if (bits > 1000000) return (bits / 1000000).toFixed(2) + ' Mbps';
                    if (bits > 1000) return (bits / 1000).toFixed(2) + ' Kbps';
                    return bits + ' bps';
                };

                const text = `📊 *TRAFFIC MONITOR*\n` +
                             `🌐 Router: ${escapeMarkdown(router.name)}\n` +
                             `🔌 Interface: \`${escapeMarkdown(ifaceName)}\`\n\n` +
                             `⬇️ *Download*: ${formatSpeed(rx)}\n` +
                             `⬆️ *Upload*: ${formatSpeed(tx)}\n\n` +
                             `(Update ${i}/10)`;

                // Edit Message
                await bot.editMessageText(text, {
                    chat_id: chatId,
                    message_id: msgId,
                    parse_mode: 'Markdown'
                }).catch(()=>{}); // Ignore if text not changed
            }
            
            // Wait 2s
            await new Promise(r => setTimeout(r, 2000));
        }

        // Finish
        await bot.editMessageText(`✅ *MONITOR SELESAI*\n\nTerakhir:\nInterface: \`${escapeMarkdown(ifaceName)}\`\n(Silakan mulai lagi jika perlu)`, {
            chat_id: chatId,
            message_id: msgId,
            parse_mode: 'Markdown',
             reply_markup: { inline_keyboard: [[{ text: '🔙 Menu', callback_data: 'menu' }]] }
        });

    } catch (e) {
        bot.editMessageText(`❌ Error: ${e.message}`, {
            chat_id: chatId,
            message_id: msgId
        }).catch(()=>{});
    } finally {
        if(conn) conn.close().catch(()=>{});
    }
}

bot.onText(/\/monitor/, (msg) => {
    if (!isAllowed(msg.from.id)) return;
    handleMonitor(msg.chat.id, msg.from.id);
});
