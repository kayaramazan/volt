import { start, SCRATCH, type Who } from './f3-lib';
(async () => { for (const w of process.argv.slice(2) as Who[]) console.log(w, await start(w, { NODE_OPTIONS: `--require ${__dirname}/f3-ipc-hook.js`, F3_IPC_LOG: `${SCRATCH}/ipc-${w}.log` })); process.exit(0); })();
