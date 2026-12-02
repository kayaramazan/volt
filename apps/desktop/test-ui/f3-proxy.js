// toggleable reverse proxy: node f3-proxy.js <listenPort> <targetBase> <flagFile>; flagFile exists => 503 (offline)
const http = require('http'), fs = require('fs'), { URL } = require('url');
const [lp, target, flag] = process.argv.slice(2); const t = new URL(target);
http.createServer((q, s) => {
  if (fs.existsSync(flag)) { s.statusCode = 503; return s.end('offline'); }
  const p = http.request({ host: t.hostname, port: t.port, path: q.url, method: q.method, headers: q.headers }, (r) => { s.writeHead(r.statusCode, r.headers); r.pipe(s); });
  p.on('error', () => { try { s.statusCode = 502; s.end(); } catch {} }); q.pipe(p); s.on('close', () => p.destroy());
}).listen(+lp, '127.0.0.1');
