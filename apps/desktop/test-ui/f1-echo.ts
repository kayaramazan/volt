// Local mock echo server for F1 UI tests: replies with the request headers, url and body as JSON.
import http from 'node:http';
const port = Number(process.argv[2] ?? 9455);
http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = JSON.stringify({ url: req.url, method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString() });
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(body);
  });
}).listen(port, '127.0.0.1', () => console.log('echo on', port));
