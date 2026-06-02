const TelegramBot = require('node-telegram-bot-api');
const { RouterOSAPI } = require('node-routeros');
const moment = require('moment');
const fs = require('fs-extra');
const path = require('path');

// Load configurations
const configPath = path.join(__dirname, 'config.json');
const routersPath = path.join(__dirname, 'router.json');

let config;
let routersConfig;

try {
    config = fs.readJsonSync(configPath);
    routersConfig = fs.readJsonSync(routersPath);
} catch (err) {
    console.error('Error reading configuration files:', err);
    process.exit(1);
}

const bot = new TelegramBot(config.telegram.token, { polling: false });
const chatId = config.telegram.chatId;

// Store active sessions per router: routerName -> Map(userName -> sessionData)
const routerSessions = new Map();

class RouterMonitor {
    constructor(routerConfig) {
        this.config = routerConfig;
        this.client = null;
        this.isConnected = false;
        this.sessions = new Map(); // userName -> sessionData
        this.reconnectTimeout = null;
        this.initialPollComplete = false;
    }

    async connect() {
        try {
            console.log(`[${this.config.name}] Connecting to ${this.config.host}:${this.config.port}...`);
            this.client = new RouterOSAPI({
                host: this.config.host,
                port: this.config.port,
                user: this.config.user,
                password: this.config.password,
                keepalive: true
            });

            await this.client.connect();
            console.log(`[${this.config.name}] Connected!`);
            this.isConnected = true;
            this.startPolling();

            this.client.on('close', () => {
                console.log(`[${this.config.name}] Connection closed.`);
                this.handleDisconnect();
            });

            this.client.on('error', (err) => {
                console.error(`[${this.config.name}] Error:`, err.message);
                this.handleDisconnect();
            });

        } catch (err) {
            console.error(`[${this.config.name}] Connection failed:`, err.message);
            this.handleDisconnect();
        }
    }

    handleDisconnect() {
        this.isConnected = false;
        if (this.reconnectTimeout) clearTimeout(this.reconnectTimeout);
        this.reconnectTimeout = setTimeout(() => this.connect(), 10000); // Retry every 10s
    }

    startPolling() {
        const poll = async () => {
            if (!this.isConnected) return;
            try {
                const active = await this.client.write('/ppp/active/print');
                this.checkChanges(active);
            } catch (err) {
                console.error(`[${this.config.name}] Polling error:`, err.message);
                // Don't disconnect immediately on one poll error, but user might have disconnected
                if (err.message.includes('Not connected') || err.message.includes('Stream ended')) {
                   this.handleDisconnect();
                }
            }
            setTimeout(poll, config.pollingInterval || 5000);
        };
        poll();
    }

    checkChanges(activeList) {
        const currentUsers = new Set();
        const now = moment().format('YYYY-MM-DD HH:mm:ss');
        const isFirstPoll = this.sessions.size === 0 && !this.initialPollComplete;

        activeList.forEach(session => {
            const userName = session.name;
            const remoteAddress = session['address'] || 'Unknown'; 
            const macAddress = session['caller-id'] || 'Unknown';
            currentUsers.add(userName);

            if (!this.sessions.has(userName)) {
                // New Connection
                this.sessions.set(userName, { ...session, lastSeen: Date.now() });
                
                // Only send notification if it's NOT the first poll (startup)
                if (!isFirstPoll) {
                    const msg = `✅ <b>KONEK (PPPoE)</b>\n\n` +
                                `<b>Router:</b> ${this.config.name}\n` +
                                `<b>User:</b> ${userName}\n` +
                                `<b>IP Remote:</b> ${remoteAddress}\n` +
                                `<b>Mac:</b> ${macAddress}\n` +
                                `<b>Waktu:</b> ${now}`;
                    
                    console.log(`[${this.config.name}] + ${userName} connected.`);
                    this.sendTelegram(msg);
                }
            } else {
                 this.sessions.set(userName, { ...session, lastSeen: Date.now() });
            }
        });
        
        if (isFirstPoll) {
             console.log(`[${this.config.name}] Initial Scan Complete. Tracking ${this.sessions.size} sessions.`);
             this.initialPollComplete = true;
        }

        // Check for disconnections
        for (const [userName, session] of this.sessions) {
            if (!currentUsers.has(userName)) {
                // Disconnected
                const remoteAddress = session['address'] || 'Unknown';
                const macAddress = session['caller-id'] || 'Unknown';
                const msg = `❌ <b>DISKONEK (PPPoE)</b>\n\n` +
                            `<b>Router:</b> ${this.config.name}\n` +
                            `<b>User:</b> ${userName}\n` +
                            `<b>IP Remote:</b> ${remoteAddress}\n` +
                            `<b>Mac:</b> ${macAddress}\n` +
                            `<b>Waktu:</b> ${now}`;
                
                console.log(`[${this.config.name}] - ${userName} disconnected.`);
                this.sendTelegram(msg);
                this.sessions.delete(userName);
            }
        }
    }

    sendTelegram(message) {
        if (bot && chatId) {
            bot.sendMessage(chatId, message, { parse_mode: 'HTML' }).catch(err => {
                console.error(`Telegram Error:`, err.message);
            });
        }
    }
}

// Initialize Monitors
routersConfig.forEach(routerConf => {
    const monitor = new RouterMonitor(routerConf);
    monitor.connect();
});

console.log('Bot started...');
