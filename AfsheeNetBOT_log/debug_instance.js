const { RouterOSAPI } = require('node-routeros');
const fs = require('fs-extra');
const path = require('path');

const routersPath = path.join(__dirname, 'router.json');
const routersConfig = fs.readJsonSync(routersPath);
const config = routersConfig[0]; // Take the first router

console.log(`Connecting to ${config.host}...`);

const client = new RouterOSAPI({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    keepalive: true
});

client.connect().then(() => {
    console.log('Connected!');
    console.log('Client keys:', Object.keys(client));
    console.log('Client prototype keys:', Object.getOwnPropertyNames(Object.getPrototypeOf(client)));
    
    // Try to see if there is a way to get menu or write
    if (client.write) console.log('Has write method');
    if (client.cmd) console.log('Has cmd method');
    
    client.close();
}).catch(err => {
    console.error('Connection failed:', err);
});
