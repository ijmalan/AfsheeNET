const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const { RouterOSAPI } = require('node-routeros');

// Connection Helper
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
        keepalive: false
    });

    console.log(`Connecting to Mikrotik ${host}:${port}...`);
    await conn.connect();
    return conn;
}

async function isolateOverdueUsers() {
    let conn;
    try {
        conn = await getMikrotikClient();
        console.log('Connected. Fetching secrets...');
        
        const secrets = await conn.write('/ppp/secret/print');
        let isolatedCount = 0;
        let skippedCount = 0;

        for (const secret of secrets) {
            const name = secret.name;
            const currentProfile = secret.profile;
            const currentComment = secret.comment || "";
            const id = secret['.id'];

            // We only Isolate if:
            // 1. Comment says "BELUM-BAYAR"
            // 2. Profile is NOT YET "PROFIL-ISOLIR"
            
            if (currentComment.includes('BELUM-BAYAR') && currentProfile !== 'PROFIL-ISOLIR') {
                console.log(`[ISOLATING] ${name}: Found tag 'BELUM-BAYAR'. Switching ${currentProfile} -> PROFIL-ISOLIR`);
                
                // Update profile
                await conn.write('/ppp/secret/set', [
                     `=.id=${id}`,
                     `=profile=PROFIL-ISOLIR`
                     // Comment is left as-is (e.g. "BELUM-BAYAR | 20mb"), so we know where to restore later
                ]);

                // Kick active session
                const allActive = await conn.write('/ppp/active/print');
                const activeUser = allActive.find(u => u.name === name);
                
                if (activeUser) {
                    console.log(`   -> Kicking active session for ${name}`);
                    await conn.write('/ppp/active/remove', [`=.id=${activeUser['.id']}`]);
                }
                
                isolatedCount++;
            } else {
                skippedCount++;
            }
        }

        console.log('-----------------------------------');
        console.log(`Job Complete.`);
        console.log(`Isolated Now: ${isolatedCount}`);
        console.log(`Skipped (Paid or Already Isolated): ${skippedCount}`);

    } catch (error) {
        console.error('CRITICAL ERROR:', error);
    } finally {
        if (conn) conn.close().catch(e => {});
    }
}

isolateOverdueUsers();
