// Plain static server for apps/web/out (what the host serves): dir/ -> dir/index.html, 404.html otherwise.
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '../out'); const port = Number(process.argv[2] || 3200);
// apply public/_headers (Cloudflare/Netlify syntax): blocks of path pattern + indented headers
const rules = []; try { let cur = null; for (const l of fs.readFileSync(path.join(root, '_headers'), 'utf8').split('\n')) { if (!l.trim() || l.startsWith('#')) continue; if (/^\s/.test(l)) { const i = l.indexOf(':'); cur.h[l.slice(0, i).trim()] = l.slice(i + 1).trim(); } else { cur = { pat: l.trim(), h: {} }; rules.push(cur); } } } catch {}
const hdrs = (p) => { const o = {}; for (const r of rules) { const pre = r.pat.replace(/\*$/, ''); if (r.pat.endsWith('*') ? p.startsWith(pre) : p === r.pat) Object.assign(o, r.h); } return o; };
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.txt': 'text/plain', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); let f = path.join(root, p);
  if (!f.startsWith(root)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) { if (!p.endsWith('/')) { res.writeHead(308, { Location: p + '/' + (req.url.includes('?') ? '?' + req.url.split('?')[1] : '') }); return res.end(); } f = path.join(f, 'index.html'); }
  if (!fs.existsSync(f)) { res.writeHead(404, { ...hdrs(p), 'Content-Type': types['.html'] }); return res.end(fs.readFileSync(path.join(root, '404.html'))); }
  res.writeHead(200, { ...hdrs(p), 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
}).listen(port, '127.0.0.1', () => console.log('static', port));
