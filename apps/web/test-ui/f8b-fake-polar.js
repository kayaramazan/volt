// Preloaded into the backend (node -r). Replaces the Polar client with a
// file-backed fake: state in $FAKE_POLAR_STATE = {subs:{}, sessions:{}, calls:[]}.
// Subscriptions and checkouts are in Polar's API shape. `update` follows
// Polar: next_period parks the change in pending_update, anything else
// applies it at once, {pending_update: null} drops a parked change.
const fs = require('fs');
const path = require('path');
const F = process.env.FAKE_POLAR_STATE;
const rd = () => { try { return JSON.parse(fs.readFileSync(F, 'utf8')); } catch { return { subs: {}, sessions: {}, calls: [] }; } };
const wr = (s) => fs.writeFileSync(F, JSON.stringify(s, null, 1));
const log = (op, args) => { const s = rd(); s.calls.push({ op, args, t: Date.now() }); wr(s); };
let n = 0;
const fake = {
  subscriptions: {
    get: async (id) => { log('subscriptions.get', id); const s = rd(); if (!s.subs[id]) throw new Error('no such subscription ' + id); return s.subs[id]; },
    update: async (id, p) => {
      log('subscriptions.update', p);
      const s = rd(); const sub = s.subs[id];
      if ('pending_update' in p && p.pending_update === null) sub.pending_update = null;
      else if (p.proration_behavior === 'next_period') sub.pending_update = { seats: p.seats };
      else { sub.seats = p.seats; sub.pending_update = null; }
      wr(s); return sub;
    },
  },
  checkouts: {
    create: async (p) => { const id = 'co_fake_' + (++n) + '_' + Date.now(); log('checkout.create', p); return { id, url: 'https://checkout.polar.test/c/' + id }; },
    get: async (id) => { log('checkout.get', id); const s = rd(); if (!s.sessions[id]) throw new Error('no checkout ' + id); return s.sessions[id]; },
  },
  customerSessions: { create: async (p) => { log('portal.create', p); return { customer_portal_url: 'https://portal.polar.test/p/x' }; } },
};
const root = process.env.BACKEND_BUILD;
require(path.join(root, 'billing/polar.client.js')).setPolarClientForTests(fake);
