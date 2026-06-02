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

async function tagUnpaidUsers() {
    let conn;
    try {
        conn = await getMikrotikClient();
        console.log('Connected. Fetching secrets...');
        
        const secrets = await conn.write('/ppp/secret/print');
        console.log(`Total users found: ${secrets.length}`);
        
        let updatedCount = 0;
        let skippedCount = 0;

        for (const secret of secrets) {
            const name = secret.name;
            const currentProfile = secret.profile;
            const currentComment = secret.comment || "";
            const id = secret['.id'];

            // Skip if already tagged or isolated
            if (currentComment.includes('BELUM-BAYAR')) {
                console.log(`[SKIP] ${name}: Already marked (Comment: ${currentComment})`);
                skippedCount++;
                continue;
            }

            if (currentProfile === 'PROFIL-ISOLIR') {
                 console.log(`[SKIP] ${name}: Already Isolated`);
                 skippedCount++;
                 continue;
            }

            // Create new comment preserving profile
            // Format: "BELUM-BAYAR | [ProfileName]"
            const newComment = `BELUM-BAYAR | ${currentProfile}`;

            console.log(`[UPDATE] ${name}: Status LUNAS -> BELUM-BAYAR. Saving profile: ${currentProfile}`);
            
            // Use strict protocol syntax
            await conn.write('/ppp/secret/set', [
                `=.id=${id}`,
                `=comment=${newComment}`
                // We DO NOT change the profile yet, they just haven't paid next month's bill
            ]);
            
            updatedCount++;
        }

        console.log('-----------------------------------');
        console.log(`Job Complete.`);
        console.log(`Updated: ${updatedCount}`);
        console.log(`Skipped: ${skippedCount}`);

    } catch (error) {
        console.error('CRITICAL ERROR:', error);
    } finally {
        if (conn) conn.close().catch(e => {});
    }
}

tagUnpaidUsers();
