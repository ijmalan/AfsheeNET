const { RouterOSAPI } = require('node-routeros');
const fs = require('fs-extra');
const path = require('path');

const routersPath = path.join(__dirname, 'router.json');
const routersConfig = fs.readJsonSync(routersPath);
const config = routersConfig[0];

console.log(`Connecting to ${config.host}...`);

const client = new RouterOSAPI({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    keepalive: true
});

client.connect().then(async () => {
    console.log('Connected!');
    try {
        console.log('Fetching PPP Active...');
        const active = await client.write('/ppp/active/print');
        console.log('Result type:', typeof active);
        console.log('Result is array?', Array.isArray(active));
        if (Array.isArray(active) && active.length > 0) {
            console.log('First item:', active[0]);
        } else {
            console.log('Empty result or not an array:', active);
        }
    } catch (err) {
        console.error('Write failed:', err);
    }
    client.close();
}).catch(err => {
    console.error('Connection failed:', err);
});
