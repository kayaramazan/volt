// --require hook for the Electron main process: logs every ipcMain.handle invocation (channel + ms) to $F3_IPC_LOG.
const fs = require('node:fs');
const Module = require('node:module');
const log = process.env.F3_IPC_LOG;
const orig = Module._load;
let patched = false;
Module._load = function (request, parent, isMain) {
  const r = orig.apply(this, arguments);
  if (!patched && request === 'electron' && r && typeof r === 'object' && r.ipcMain && log) {
    patched = true;
    const ipcMain = r.ipcMain; const h = ipcMain.handle.bind(ipcMain);
    ipcMain.handle = (ch, fn) => h(ch, (e, ...a) => { try { fs.appendFileSync(log, JSON.stringify({ t: Date.now(), ch, a: /^(chain:(save|create|delete|importLegacy)|globals:|conflict:)/.test(ch) ? JSON.stringify(a).slice(0, 300) : undefined }) + '\n'); } catch {} const fd = process.env.F3_FLAG_DIR; if (fd) { const k = ch.replace(/:/g, '-'); try { if (fs.existsSync(`${fd}/fail-${k}`)) throw new Error('F3 injected failure'); } catch (x) { if (x.message === 'F3 injected failure') return Promise.reject(x); } try { const d = +fs.readFileSync(`${fd}/delay-${k}`, 'utf8'); if (d > 0) return new Promise((r) => setTimeout(r, d)).then(() => fn(e, ...a)); } catch {} } return fn(e, ...a); });
  }
  return r;
};
