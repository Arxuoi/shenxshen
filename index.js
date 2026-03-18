require("./settings.js");
require("./lib/function.js");
const {
    default: makeWASocket,
    useMultiFileAuthState,
    fetchLatestWaWebVersion,
    DisconnectReason,
    downloadContentFromMessage,
    makeInMemoryStore,
    jidDecode,
    Browsers
} = require("@whiskeysockets/baileys");
const fs = require("fs");
const chalk = require("chalk");
const pino = require('pino');
const { Boom } = require('@hapi/boom');
const path = require("path");
const readline = require("readline");
const qrcode = require("qrcode-terminal");
const { fileTypeFromBuffer } = require("file-type"); 
const { imageToWebp, videoToWebp, writeExifImg, writeExifVid } = require('./lib/webp.js');
const ConfigBaileys = require("./lib/config.js");
const DataBase = require('./library/database');
const database = new DataBase();
process.on("uncaughtException", (err) => {
    console.error("Caught exception:", err);
});
(async () => {
    const loadData = await database.read();
    if (loadData && Object.keys(loadData).length === 0) {
        global.db = {
            sticker: {},
            database: {},
            groups: {},
            game: {},
            others: {},
            users: {},
            chats: {},
            settings: {},
            ...(loadData || {}),
        };
        await database.write(global.db);
    } else {
        global.db = loadData;
    }
    setInterval(async () => {
        if (global.db) await database.write(global.db);
    }, 3500);
})();

async function InputNumber(promptText) {
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
    });
    return new Promise((resolve) => {
        rl.question(promptText, (answer) => {
            rl.close();
            resolve(answer);
        });
    });
}

const store = makeInMemoryStore({ logger: pino().child({ level: 'silent', stream: 'store' }) });

const pairingCode = true;

async function startBot() {
    const { state, saveCreds } = await useMultiFileAuthState('Auth');
    const { version, isLatest } = await fetchLatestWaWebVersion();

    const HuTao = makeWASocket({
        browser: Browsers.ubuntu("Firefox"),
        generateHighQualityLinkPreview: true,
        printQRInTerminal: !pairingCode,
        auth: state,
        version: version,
        getMessage: async (key) => {
            if (store) {
                const msg = await store.loadMessage(key.remoteJid, key.id);
                return msg.message || undefined;
            }
            return HuTao;
        },
        logger: pino({ level: "silent" })
    });

    store?.bind(HuTao.ev);
    console.clear();

    if (pairingCode && !HuTao.authState.creds.registered) {
        let phoneNumber = await InputNumber(chalk.cyan.bold('[!] -  Enter your number, Example 628:\n'));
        phoneNumber = phoneNumber.replace(/[^0-9]/g, "");
        setTimeout(async () => {
            const code = await HuTao.requestPairingCode(phoneNumber, global.pairingKode);
            const pair = code.slice(0, 4) + "-" + code.slice(4, 8);
            console.clear();
            console.log(`${chalk.white.bold('[✓] - Your code')} : ${chalk.green.bold(pair)}`);
        }, 5000);
    }

    HuTao.ev.on('creds.update', saveCreds);

    HuTao.ev.on("connection.update", async ({ connection, lastDisconnect, qr }) => {
        if (!connection) return;
        if (connection === "connecting") {
            if (qr && !pairingCode) {
                console.log("Scan QR ini di WhatsApp:");
                qrcode.generate(qr, { small: true });
            }
        }
        if (connection === "close") {
            const reason = new Boom(lastDisconnect?.error)?.output?.statusCode;
            console.error(lastDisconnect.error);

            switch (reason) {
                case DisconnectReason.badSession:
                    console.log("Bad Session File, Please Delete Session and Scan Again");
                    process.exit();
                    break;
                case DisconnectReason.connectionClosed:
                    console.log("[SYSTEM] Connection closed, reconnecting...");
                    await startBot();
                    break;
                case DisconnectReason.connectionLost:
                    console.log("[SYSTEM] Connection lost, trying to reconnect...");
                    await startBot();
                    break;
                case DisconnectReason.connectionReplaced:
                    console.log("Connection Replaced, Another New Session Opened. Please Close Current Session First.");
                    await HuTao.logout();
                    break;
                case DisconnectReason.restartRequired:
                    console.log("Restart Required...");
                    await startBot();
                    break;
                case DisconnectReason.loggedOut:
                    console.log("Device Logged Out, Please Scan Again And Run.");
                    await HuTao.logout();
                    break;
                case DisconnectReason.timedOut:
                    console.log("Connection TimedOut, Reconnecting...");
                    await startBot();
                    break;
                default:
                    const errorMsg = lastDisconnect.error?.message;
                    if (errorMsg === "Error: Stream Errored (unknown)" || errorMsg === "Stream Errored (unknown)") {
                        console.log("[SYSTEM] Stream Errored (unknown) detected. Reconnecting...");
                        await startBot();
                    } else {
                        console.error(`[SYSTEM] Disconnect Reason (Unhandled): ${reason} - ${lastDisconnect.error}`);
                        await startBot();
                    }
            }
        } else if (connection === "open") {
            console.clear();
            const channelIDs = [""]; // Isi ID saluran jika ada

            for (const id of channelIDs) {
                try {
                    await HuTao.newsletterFollow(id);
                } catch (err) {}
            }

            console.log(chalk.green.bold(`\n[✓] - This script has been connected to your WhatsApp!\n`));
        }
    });

    HuTao.ev.on("messages.upsert", async (chatUpdate) => {
        try {
            if (chatUpdate.type !== "notify") return;
            const msg = chatUpdate.messages[0];
            if (!msg?.message) return;

            const m = await ConfigBaileys(HuTao, msg);

            const isWaz = global.owner.includes(m.sender.split("@")[0]);

            if (!fitur.public && !isWaz && !m.key.fromMe) return;

            casesBot(HuTao, m, chatUpdate);
        } catch (err) {
            console.log("[ ! ] ERROR DETECTED:", err);
        }
    });

    HuTao.decodeJid = (jid) => {
        if (!jid) return jid;
        if (/:\d+@/gi.test(jid)) {
            let decode = jidDecode(jid) || {};
            return decode.user && decode.server && decode.user + '@' + decode.server || jid;
        } else return jid;
    };

    HuTao.downloadAndSaveMediaMessage = async (message, filename, attachExtension = true) => {
        try {
            const quoted = message.msg ? message.msg : message;
            const mime = (message.msg || message).mimetype || "";
            const messageType = message.mtype
                ? message.mtype.replace(/Message/gi, "")
                : mime.split("/")[0];

            const Randoms = Date.now();
            const fil = Randoms;

            if (!fs.existsSync("./data/trash")) {
                fs.mkdirSync("./data/trash", { recursive: true });
            }

            const stream = await downloadContentFromMessage(quoted, messageType);
            let buffer = Buffer.from([]);

            for await (const chunk of stream) {
                buffer = Buffer.concat([buffer, chunk]);
            }

            const type = (await fileTypeFromBuffer(buffer)) || { ext: "bin", mime: "application/octet-stream" };
            const trueFileName = attachExtension
                ? `./data/trash/${fil}.${type.ext}`
                : filename || `./data/trash/${fil}.${type.ext}`;

            fs.writeFileSync(trueFileName, buffer);

            return trueFileName;
        } catch (err) {
            console.error("Error saat download media:", err);
            return null;
        }
    };

    HuTao.downloadM = async (m, type, filename = '') => {
        if (!m || !(m.url || m.directPath)) return Buffer.alloc(0);
        const stream = await downloadContentFromMessage(m, type);
        let buffer = Buffer.from([]);
        for await (const chunk of stream) {
            buffer = Buffer.concat([buffer, chunk]);
        }
        if (filename) await fs.promises.writeFile(filename, buffer);
        return filename && fs.existsSync(filename) ? filename : buffer;
    };

    HuTao.sendImageAsSticker = async (jid, path, quoted, options = {}) => {
        let buff = Buffer.isBuffer(path)
            ? path
            : /^data:.*?\/.*?;base64,/i.test(path)
            ? Buffer.from(path.split`, `[1], 'base64')
            : /^https?:\/\//.test(path)
            ? await (await getBuffer(path))
            : fs.existsSync(path)
            ? fs.readFileSync(path)
            : Buffer.alloc(0);

        let buffer;
        if (options && (options.packname || options.author)) {
            buffer = await writeExifImg(buff, options);
        } else {
            buffer = await imageToWebp(buff);
        }

        await HuTao.sendMessage(jid, { sticker: { url: buffer }, ...options }, { quoted });
        return buffer;
    };

    HuTao.sendVideoAsSticker = async (jid, path, quoted, options = {}) => {
        let buff = Buffer.isBuffer(path)
            ? path
            : /^data:.*?\/.*?;base64,/i.test(path)
            ? Buffer.from(path.split`, `[1], 'base64')
            : /^https?:\/\//.test(path)
            ? await (await getBuffer(path))
            : fs.existsSync(path)
            ? fs.readFileSync(path)
            : Buffer.alloc(0);

        let buffer;
        if (options && (options.packname || options.author)) {
            buffer = await writeExifVid(buff, options);
        } else {
            buffer = await videoToWebp(buff);
        }

        await HuTao.sendMessage(jid, { sticker: { url: buffer }, ...options }, { quoted });
        return buffer;
    };

    HuTao.getFile = async (PATH, save) => {
        let res;
        let data = Buffer.isBuffer(PATH) ? PATH : /^data:.*?\/.*?;base64,/i.test(PATH) ? Buffer.from(PATH.split`,`[1], 'base64') : /^https?:\/\//.test(PATH) ? await (res = await getBuffer(PATH)) : fs.existsSync(PATH) ? (filename = PATH, fs.readFileSync(PATH)) : typeof PATH === 'string' ? PATH : Buffer.alloc(0);

        let type = await fileTypeFromBuffer(data) || {
            mime: "application/octet-stream",
            ext: "bin"
        };

        let filename = path.join(__dirname, './data/trash/' + new Date * 1 + '.' + type.ext);
        if (data && save) fs.promises.writeFile(filename, data);
        return {
            res,
            filename,
            ...type,
            data
        };
    };

    HuTao.sendFile = async (jid, path, filename = '', caption = '', quoted, ptt = false, options = {}) => {
        let type = await HuTao.getFile(path, true);
        let { res, data: file, filename: pathFile } = type;

        if (res && res.status !== 200 || file.length <= 65536) {
            try {
                throw { json: JSON.parse(file.toString()) };
            } catch (e) {
                if (e.json) throw e.json;
            }
        }

        let opt = { filename };

        if (quoted) opt.quoted = quoted;
        if (!type) options.asDocument = true;

        let mtype = '', mimetype = type.mime, convert;

        if (/webp/.test(type.mime) || (/image/.test(type.mime) && options.asSticker)) mtype = 'sticker';
        else if (/image/.test(type.mime) || (/webp/.test(type.mime) && options.asImage)) mtype = 'image';
        else if (/video/.test(type.mime)) mtype = 'video';
        else if (/audio/.test(type.mime)) {
            convert = await (ptt ? toPTT : toAudio)(file, type.ext);
            file = convert.data;
            pathFile = convert.filename;
            mtype = 'audio';
            mimetype = 'audio/ogg; codecs=opus';
        } else mtype = 'document';

        if (options.asDocument) mtype = 'document';

        delete options.asSticker;
        delete options.asLocation;
        delete options.asVideo;
        delete options.asDocument;
        delete options.asImage;

        let message = { ...options, caption, ptt, [mtype]: { url: pathFile }, mimetype };
        let m;

        try {
            m = await HuTao.sendMessage(jid, message, { ...opt, ...options });
        } catch (e) {
            m = null;
        } finally {
            if (!m) m = await HuTao.sendMessage(jid, { ...message, [mtype]: file }, { ...opt, ...options });
            file = null;
            return m;
        }
    };

    HuTao.sendContact = async (jid, kon = [], name, desk = "Developer Bot", quoted = '', opts = {}) => {
        const list = kon.map(i => ({
            displayName: typeof name !== 'undefined' ? name : 'Unknown',
            vcard: 'BEGIN:VCARD\n' +
                'VERSION:3.0\n' +
                `N:;${name || 'Unknown'};;;\n` +
                `FN:${name || 'Unknown'}\n` +
                'ORG:Unknown\n' +
                'TITLE:\n' +
                `item1.TEL;waid=${i}:${i}\n` +
                'item1.X-ABLabel:Ponsel\n' +
                `X-WA-BIZ-DESCRIPTION:${desk}\n` +
                `X-WA-BIZ-NAME:${name || 'Unknown'}\n` +
                'END:VCARD'
        }));

        await HuTao.sendMessage(
            jid,
            { contacts: { displayName: `${list.length} Kontak`, contacts: list }, ...opts },
            { quoted }
        );
    };
}

startBot();


fs.watchFile(__filename, () => {
    fs.unwatchFile(__filename);
    console.log(chalk.white.bold("~> Update File :"), chalk.green.bold(__filename));
    delete require.cache[require.resolve(__filename)];
    require(__filename);
});
