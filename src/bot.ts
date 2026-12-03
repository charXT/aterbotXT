import Mineflayer from 'mineflayer';
import readline from 'node:readline';
import { sleep, getRandom } from "./utils.ts";
import CONFIG from "../config.json" with { type: 'json' };

let loop: NodeJS.Timeout;
let bot: Mineflayer.Bot;
let connected = false;

// echo suppression
const SELF_ECHO_WINDOW = 1500;
let muteUntil = 0;
let lastPrinted = '';
let lastPrintedAt = 0;

// command watchdog
let pendingCommand: NodeJS.Timeout | null = null;

// chat out, serialized so pasting several lines doesn't trip the spam kick
let chatQueue: Promise<void> = Promise.resolve();
const sendRaw = (message: string, mute: boolean): void => {
        chatQueue = chatQueue.then(async () => {
                if (!connected) return;
                if (mute) muteUntil = Date.now() + SELF_ECHO_WINDOW;
                bot.chat(message.slice(0, 256));
                await sleep(400);
        }).catch(() => {});
};

const shouldSuppress = (text: string): boolean => {
        const now = Date.now();

        // bare line right after we spoke = the plugin's raw copy of our own message
        const bare = !/^<[^>]+>/.test(text);
        if (bare && now < muteUntil) return true;

        // same line twice in a row
        if (text === lastPrinted && now - lastPrintedAt < 2000) return true;

        return false;
};

const print = (text: string): void => {
        lastPrinted = text;
        lastPrintedAt = Date.now();
        console.log(text);
};

const disconnect = (): void => {
        clearInterval(loop);
        if (pendingCommand) { clearTimeout(pendingCommand); pendingCommand = null; }
        bot?.quit?.();
        bot?.end?.();
};
const reconnect = async (): Promise<void> => {
        console.log('Trying to reconnect in ' + (CONFIG.action.retryDelay / 1000) + ' seconds...\n');

        disconnect();
        await sleep(CONFIG.action.retryDelay);
        createBot();
        return;
};

const createBot = (): void => {
        bot = Mineflayer.createBot({
                host: CONFIG.client.host,
                port: +CONFIG.client.port,
                username: CONFIG.client.username,
                version: "1.21.1"
        } as const);


        bot.on('error', error => {
                console.error('AFKBot got an error: ' + error);
        });
        bot.once('kicked', rawResponse => {
                console.error('\n\nAFKbot is disconnected: ' + rawResponse);
        });
        bot.once('end', () => { connected = false; void reconnect(); });

        // chat in
        bot.on('message', (jsonMsg, position) => {
                if (position === 'actionBar') return;

                if (pendingCommand) { clearTimeout(pendingCommand); pendingCommand = null; }

                const text = jsonMsg.toString().trim();
                if (!text || shouldSuppress(text)) return;

                print(text);
        });

        bot.once('spawn', () => {
                const changePos = async (): Promise<void> => {
                        const lastAction = getRandom(CONFIG.action.commands) as Mineflayer.ControlState;
                        const halfChance: boolean = Math.random() < 0.5? true : false; // 50% chance to sprint

                        // console.debug(lastAction + (halfChance ? " with sprinting" : ''));

                        bot.setControlState('sprint', halfChance);
                        bot.setControlState(lastAction, true); // starts the selected random action

                        await sleep(CONFIG.action.holdDuration);
                        bot.clearControlStates();
                        return;
                };
                const changeView = async (): Promise<void> => {
                        const yaw = (Math.random() * Math.PI) - (0.5 * Math.PI),
                                pitch = (Math.random() * Math.PI) - (0.5 * Math.PI);

                        await bot.look(yaw, pitch, false);
                        return;
                };

                loop = setInterval(() => {
                        changeView();
                        changePos();
                }, CONFIG.action.holdDuration);
        });
        bot.once('login', () => {
                connected = true;
                console.log('AFKBot logged in ' + bot.username + '\n\n');
        });
};

// chat out wiring, registered once so it survives reconnects
const setupConsole = (): void => {
        const rl = readline.createInterface({
                input: process.stdin,
                output: process.stdout,
                terminal: false
        });

        rl.on('line', line => {
                const message = line.trim();
                if (!message) return;
                if (!connected) { console.log('(not connected, message dropped)'); return; }

                if (message.startsWith('/')) {
                        sendRaw(message, false); // no echo to suppress, keep the reply
                        console.log('> ' + message);

                        if (pendingCommand) clearTimeout(pendingCommand);
                        pendingCommand = setTimeout(() => {
                                pendingCommand = null;
                                console.log('(no output for ' + message + ' after 3s)');
                        }, 3000);
                } else {
                        sendRaw(message, true); // let the server's formatted echo be the output
                }
        });
};

export default (): void => {
        setupConsole();
        createBot();
}; 
