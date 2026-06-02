require('dotenv').config();
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const { RouterOSAPI } = require('node-routeros');

// Initialize WhatsApp Client
const client = new Client({
    authStrategy: new LocalAuth(),
    puppeteer: {
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
    },
    webVersionCache: {
        type: 'remote',
        remotePath: 'https://raw.githubusercontent.com/wppconnect-team/wa-version/main/html/2.2412.54.html',
    }
});

// Mikrotik Connection Helper
async function getMikrotikClient() {
    let host = process.env.MIKROTIK_IP;
    let port = process.env.MIKROTIK_PORT ? parseInt(process.env.MIKROTIK_PORT) : 8728;

    if (host.includes(':')) {
        const parts = host.split(':');
        host = parts[0];
        port = parseInt(parts[1]);
    }

    const conn = new RouterOSAPI({
        host: host,
        port: port,
        user: process.env.MIKROTIK_USER,
        password: process.env.MIKROTIK_PASSWORD,
        keepalive: true
    });

    console.log(`Connecting to Mikrotik ${host}:${port}...`);
    await conn.connect();
    console.log('Mikrotik Connected!');
    return conn;
}

// WhatsApp Client Events
client.on('qr', (qr) => {
    qrcode.generate(qr, { small: true });
    console.log('QR RECEIVED @ ' + new Date().toLocaleString());
    console.log('Please scan the QR code with your WhatsApp.');
});

client.on('ready', () => {
    console.log('Client is ready!');
});

// Helper to find user (JS filtering for reliability)
async function findMikrotikUser(conn, username) {
    console.log(`DEBUG: Fetching all secrets to find '${username}'...`);
    const allSecrets = await conn.write('/ppp/secret/print');
    console.log(`DEBUG: Fetched ${allSecrets.length} secrets.`);

    const found = allSecrets.find(s => s.name === username);
    if (found) {
        console.log(`DEBUG: Found match! Name: '${found.name}', ID: '${found['.id']}'`);
    } else {
        console.log(`DEBUG: No match found for '${username}'`);
    }
    return found;
}

client.on('message', async msg => {
    const chat = await msg.getChat();
    const body = msg.body.trim();

    if (body === '!menu' || body === '!help') {
        const menuMsg = `🤖 *MENU AFSHEENET BOT* 🤖

🔍 *Monitoring*
• *!cek <username>*
  Cek status & profile user.
• *!list*
  Lihat semua user (Lunas/Isolir).

💸 *Tagihan & Isolir*
• *!bayar <username>*
  Aktifkan user (Auto restore profile).
• *!isolir <username>*
  Matikan internet user (Profile Isolir).`;
        
        msg.reply(menuMsg);
    }

    else if (body.startsWith('!cek ')) {
        const username = body.split(' ')[1];
        if (!username) return msg.reply('Format salah. Gunakan: !cek <username>');

        let conn;
        try {
            conn = await getMikrotikClient();
            
            console.log(`Checking user: ${username}`);
            
            // USE HELPER FUNCTION
            const secret = await findMikrotikUser(conn, username);
            
            if (!secret) {
                msg.reply(`User ${username} tidak ditemukan.`);
            } else {
                console.log('Secret Data:', JSON.stringify(secret, null, 2)); // DEBUG LOG
                
                // DATA SAFETY CHECK
                if (secret.name !== username) {
                    console.error(`CRITICAL MISMATCH: Requested '${username}' but got '${secret.name}'`);
                    msg.reply(`Error Internal: Data salah (Got ${secret.name}).`);
                    return;
                }

                const comment = secret.comment || '';
                const currentProfile = secret.profile;
                
                let status = 'LUNAS / Normal';
                let oldProfileRaw = '';

                // Check if isolated or marked
                if (comment.includes('BELUM-BAYAR')) {
                    status = 'BELUM BAYAR (Terisolir/Akan Diisolir)';
                    if (comment.includes('|')) {
                        oldProfileRaw = comment.split('|')[1].trim();
                    }
                }

                // If currently ISOLIR, we really need that old profile
                const restoreProfile = oldProfileRaw || (currentProfile !== 'PROFIL-ISOLIR' ? currentProfile : '???');
                
                let replyText = `*Info Pelanggan*\nUser: ${username}\nStatus: ${status}\nProfile Saat Ini: ${currentProfile}`;
                if (currentProfile === 'PROFIL-ISOLIR') {
                    replyText += `\nProfile Asal: ${restoreProfile}`;
                }
                
                // Fallback text
                chat.sendMessage(replyText + "\n\nOpsi:\n1. !bayar " + username + " (Auto Restore)\n2. !isolir " + username);
            }
            
        } catch (error) {
            console.error(error);
            msg.reply('Error: ' + error.message);
        } finally {
            if (conn) conn.close().catch(e => {});
        }
    }

    else if (body === '!list') {
        let conn;
        try {
            conn = await getMikrotikClient();
            const allSecrets = await conn.write('/ppp/secret/print');
            
            if (allSecrets.length === 0) {
                return msg.reply('Belum ada data pelanggan PPPoE.');
            }

            // Sort: Unpaid first, then Alphabetical
            allSecrets.sort((a, b) => {
                const isUnpaidA = (a.comment || '').includes('BELUM-BAYAR');
                const isUnpaidB = (b.comment || '').includes('BELUM-BAYAR');
                if (isUnpaidA === isUnpaidB) return a.name.localeCompare(b.name);
                return isUnpaidA ? -1 : 1;
            });

            let responseParts = [];
            let currentMsg = `*DATA PELANGGAN (${allSecrets.length} User)*\n`;
            currentMsg += `❌ = Belum Bayar/Isolir | ✅ = Lunas\n--------------------------------\n`;

            allSecrets.forEach((s, i) => {
                const unpaid = (s.comment || '').includes('BELUM-BAYAR') || s.profile === 'PROFIL-ISOLIR';
                const icon = unpaid ? '❌' : '✅';
                const line = `${i+1}. ${s.name} (${s.profile}) ${icon}\n`;
                
                // Simple split safety
                if (currentMsg.length + line.length > 3000) {
                    responseParts.push(currentMsg);
                    currentMsg = line;
                } else {
                    currentMsg += line;
                }
            });
            responseParts.push(currentMsg);

            for (const part of responseParts) {
                await msg.reply(part);
            }

        } catch (error) {
            console.error(error);
            msg.reply('Error: ' + error.message);
        } finally {
            if (conn) conn.close().catch(e => {});
        }
    }

    else if (body.startsWith('!bayar ')) {
        // Format: !bayar username [profile]
        const args = body.split(' ');
        const username = args[1];
        let targetProfile = args[2]; // Optional if saved in comment

        if (!username) return msg.reply('Format: !bayar <username> [profile_paket]');

        let conn;
        try {
            conn = await getMikrotikClient();

            // 1. Get current data to find old profile if not provided
            let finalProfile = targetProfile;
            let commentToSet = "LUNAS"; // Or empty

            const secretData = await findMikrotikUser(conn, username);

            if (!secretData) {
                 return msg.reply('User tidak ditemukan.');
            }

            if (secretData.name !== username) {
                 msg.reply(`Error Internal: Mismatch user ${secretData.name} vs ${username}`);
                 return;
            }
            
            const currentComment = secretData.comment || "";
            
            if (!finalProfile) {
                // Try to extract from comment
                if (currentComment.includes('|')) {
                    finalProfile = currentComment.split('|')[1].trim();
                } else if (secretData.profile !== 'PROFIL-ISOLIR') {
                    // If not isolated yet, just keep current
                    finalProfile = secretData.profile;
                } else {
                    return msg.reply('❌ Gagal restore otomatis. Profile asal tidak ditemukan di comment.\nHarap ketik manual: !bayar ' + username + ' <nama_profile>');
                }
            }

            msg.reply(`Memproses pembayaran... Mengembalikan ke profile: ${finalProfile}`);
            
            // Set profile and comment
            console.log(`Sending SET command for ID: ${secretData['.id']}`);
            
            // Using Array syntax with EXPLICIT prefixes to fix "missing =.id="
            const targetId = String(secretData['.id']).trim();
            console.log(`Sending SET command. ID: ${targetId}, Profile: ${finalProfile}`);
            
            await conn.write('/ppp/secret/set', [
                `=.id=${targetId}`,
                `=comment=${commentToSet}`,
                `=profile=${finalProfile}`
            ]);
            
            // KICK USER SESSION TO APPLY CHANGES
            const allActive = await conn.write('/ppp/active/print');
            const activeUser = allActive.find(u => u.name == username);

            if (activeUser) {
               console.log(`Kicking active user: ${username}`);
               // Explicit prefix for remove too
               await conn.write('/ppp/active/remove', [`=.id=${activeUser[".id"]}`]); 
            }

            msg.reply(`✅ User ${username} telah LUNAS dan aktif kembali di profile ${finalProfile}.`);
        } catch (e) {
            console.error(e);
            msg.reply('Error: ' + e.message);
        } finally {
            if (conn) conn.close().catch(e => {});
        }
    }

    else if (body.startsWith('!isolir ')) {
        const username = body.split(' ')[1];
        if (!username) return msg.reply('Format: !isolir <username>');
        
        let conn;
        try {
            conn = await getMikrotikClient();
            
            // Get current profile
            const secret = await findMikrotikUser(conn, username);
            if (!secret) return msg.reply('User tidak ditemukan.');
            
            if (secret.name !== username) {
                 msg.reply(`Error Internal: Mismatch user ${secret.name} vs ${username}`);
                 return;
            }

            const oldProfile = secret.profile;
            const targetId = String(secret['.id']).trim();
            
            console.log(`Isolating user ${username}. ID: ${targetId}, OldProfile: ${oldProfile}`);

             // Using Array syntax with EXPLICIT prefixes
             await conn.write('/ppp/secret/set', [
                `=.id=${targetId}`,
                `=comment=BELUM-BAYAR | ${oldProfile}`,
                `=profile=PROFIL-ISOLIR`
             ]);
            
            // Kick user
             const allActive = await conn.write('/ppp/active/print');
             const activeUser = allActive.find(u => u.name == username);

             if (activeUser) {
                console.log(`Kicking active user ${username} ID: ${activeUser['.id']}`);
                await conn.write('/ppp/active/remove', [`=.id=${activeUser[".id"]}`]); 
             }
            
            msg.reply(`⚠️ User ${username} telah diisolir (Profile Asal: ${oldProfile}).`);
        } catch (e) {
            console.error("ISOLIR ERROR:", e);
            msg.reply('Error: ' + e.message);
        } finally {
            if (conn) conn.close().catch(e => {});
        }
    }
});

client.initialize().catch(err => {
    console.error('FAILED TO INITIALIZE CLIENT:', err);
});
