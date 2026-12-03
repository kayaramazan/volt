// --require hook for the Electron main process: stub shell.openExternal (log the URL to $F8_OPEN_LOG, open nothing).
const fs = require('node:fs'); const Module = require('node:module'); const log = process.env.F8_OPEN_LOG; const orig = Module._load; let patched = false;
Module._load = function (request, parent, isMain) {
  const r = orig.apply(this, arguments);
  if (!patched && request === 'electron' && r && typeof r === 'object' && r.shell && log) {
    patched = true;
    r.shell.openExternal = async (url) => { try { fs.appendFileSync(log, String(url) + '\n'); } catch {} };
  }
  return r;
};
