const { RouterOSAPI } = require('node-routeros');
const fs = require('fs');
const path = require('path');

const routersFile = path.join(__dirname, '../routers.json');

async function testConnection(config) {
    console.log(`\nTesting ${config.name} (${config.host}:${config.port})...`);
    
    // Support host:port string in config.host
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
        keepalive: false,
        timeout: 20 // 20 seconds timeout
    });

    try {
        console.log('Connecting...');
        await conn.connect();
        console.log('✅ Connected!');
        
        const identity = await conn.write('/system/identity/print');
        console.log('Hostname:', identity[0].name);
        
        conn.close().catch(()=>{});
        return true;
    } catch (e) {
        console.error('❌ Connection Failed:', e.message);
        return false;
    }
}

async function run() {
    if (!fs.existsSync(routersFile)) {
        console.error('routers.json not found!');
        return;
    }

    const routers = JSON.parse(fs.readFileSync(routersFile, 'utf8'));
    
    for (const r of routers) {
        await testConnection(r);
    }
}

run();
