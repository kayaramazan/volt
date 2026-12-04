// Tiny local stand-in for api.example.com used by the guide screenshots (port 9477).
import http from 'node:http';
let n_ = 0;
const inv = (n: number, status = 'paid') => ({ id: `inv_${1000 + n}`, customer: 'cus_acme_demo', amount: 4200 + n * 150, currency: 'usd', status, created: '2026-11-18T09:24:00Z' });
http.createServer((req, res) => {
  const u = req.url ?? '/'; res.setHeader('content-type', 'application/json'); res.setHeader('x-request-id', 'req_demo_8f31c2');
  if (u.startsWith('/invoices/') ) { res.end(JSON.stringify(inv(1))); return; }
  if (u.startsWith('/invoices')) { n_++; res.end(JSON.stringify({ data: [inv(1), inv(2, n_ % 2 ? 'open' : 'paid'), inv(3 + (n_ % 2))], has_more: false })); return; }
  if (u.startsWith('/oauth/token')) { res.end(JSON.stringify({ access_token: 'demo_' + 'token_' + 'abc123', token_type: 'Bearer', expires_in: 3600 })); return; }
  if (u.startsWith('/refunds')) { res.statusCode = 201; res.end(JSON.stringify({ id: 're_2001', invoice: 'inv_1001', status: 'pending' })); return; }
  res.statusCode = 404; res.end(JSON.stringify({ error: 'not_found' }));
}).listen(9477, '127.0.0.1');
