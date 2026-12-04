// fault-injecting proxy: node f4-proxy.js <listenPort> <targetBase> <flagPrefix>
// flags (files <prefix>.<name>): off (503 all), h500 (GET /sync/history* -> 500), h404 (history -> Nest route-not-found 404), slow (history +3s),
// r409 (POST /sync/history/restore -> 409 REVISION_CONFLICT), r409s (HISTORY_STALE), r402, r403, r422, once-<flag> not supported
const http = require('http'), fs = require('fs'), { URL } = require('url');
const [lp, target, pre] = process.argv.slice(2); const t = new URL(target); const has = (n) => fs.existsSync(`${pre}.${n}`);
const send = (s, code, body) => { s.statusCode = code; s.setHeader('content-type', 'application/json'); s.end(JSON.stringify(body)); };
http.createServer((q, s) => {
  if (has('drop')) { q.socket.destroy(); return; }
  if (has('off')) { s.statusCode = 503; return s.end('offline'); }
  const hist = q.url.includes('/sync/history');
  if (hist && q.method === 'GET') {
    if (has('h500')) return send(s, 500, { statusCode: 500, message: 'Internal server error' });
    if (has('h404')) return send(s, 404, { message: `Cannot GET ${q.url.split('?')[0]}`, error: 'Not Found', statusCode: 404 });
  }
  if (hist && q.method === 'POST') {
    if (has('r409')) return send(s, 409, { error: { code: 'REVISION_CONFLICT', message: 'Revision conflict' } });
    if (has('r409s')) return send(s, 409, { error: { code: 'HISTORY_STALE', message: 'stale' } });
    if (has('r402')) return send(s, 402, { error: { code: 'PLAN_LIMIT_EXCEEDED', message: 'limit' } });
    if (has('r403')) return send(s, 403, { error: { code: 'PLAN_READ_ONLY', message: 'read only' } });
    if (has('r422')) return send(s, 422, { error: { code: 'HISTORY_UNAVAILABLE', message: 'unavailable' } });
    if (has('r500')) return send(s, 500, { statusCode: 500, message: 'boom' });
  }
  const go = () => { const p = http.request({ host: t.hostname, port: t.port, path: q.url, method: q.method, headers: q.headers }, (r) => { s.writeHead(r.statusCode, r.headers); r.pipe(s); }); p.on('error', () => { try { s.statusCode = 502; s.end(); } catch {} }); q.pipe(p); s.on('close', () => p.destroy()); };
  if (hist && has('slow')) setTimeout(go, 3000); else go();
}).listen(+lp, '127.0.0.1');
