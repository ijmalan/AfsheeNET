require('dotenv').config({ path: '../.env' });
const { RouterOSAPI } = require('node-routeros');
const path = require('path');

// Fix path if running from scripts folder directly
require('dotenv').config({ path: path.join(__dirname, '../.env') });

async function getMikrotikClient() {
    let host = process.env.MIKROTIK_IP;
    let port = process.env.MIKROTIK_PORT ? parseInt(process.env.MIKROTIK_PORT) : 8728;

    if (host && host.includes(':')) {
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

async function resetComments() {
    let conn;
    try {
        conn = await getMikrotikClient();
        console.log('Connected. Fetching secrets...');
        
        const secrets = await conn.write('/ppp/secret/print');
        console.log(`Total users found: ${secrets.length}`);
        
        let updatedCount = 0;

        for (const secret of secrets) {
            const name = secret.name;
            const id = secret['.id'];
            
            // We set it to "LUNAS" to clear any "BELUM-BAYAR" tags
            // You can change this to "" if you want empty comments
            const newComment = "LUNAS"; 

            // Optimization: Only update if it's not already LUNAS
            if (secret.comment !== newComment) {
                 console.log(`[RESET] ${name}: '${secret.comment || ''}' -> '${newComment}'`);
                 
                 await conn.write('/ppp/secret/set', [
                    `=.id=${id}`,
                    `=comment=${newComment}`
                ]);
                updatedCount++;
            }
        }

        console.log('-----------------------------------');
        console.log(`Reset Complete.`);
        console.log(`Updated Users: ${updatedCount}`);

    } catch (error) {
        console.error('CRITICAL ERROR:', error);
    } finally {
        if (conn) conn.close().catch(e => {});
    }
}

resetComments();
