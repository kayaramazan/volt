// Preloaded into the backend (node -r). Replaces the Stripe client with a
// file-backed fake: state in $FAKE_STRIPE_STATE = {subs:{}, sessions:{}, calls:[]}.
const fs = require('fs');
const path = require('path');
const F = process.env.FAKE_STRIPE_STATE;
const rd = () => { try { return JSON.parse(fs.readFileSync(F, 'utf8')); } catch { return { subs: {}, sessions: {}, calls: [] }; } };
const wr = (s) => fs.writeFileSync(F, JSON.stringify(s, null, 1));
const log = (op, args) => { const s = rd(); s.calls.push({ op, args, t: Date.now() }); wr(s); };
let n = 0;
const fake = {
  subscriptions: {
    retrieve: async (id) => { log('subscriptions.retrieve', id); const s = rd(); if (!s.subs[id]) throw new Error('no such subscription ' + id); return s.subs[id]; },
    update: async (id, p) => { log('subscriptions.update', p); const s = rd(); s.subs[id].items.data[0].quantity = p.items[0].quantity; wr(s); return s.subs[id]; },
  },
  checkout: { sessions: {
    create: async (p) => { const id = 'cs_fake_' + (++n) + '_' + Date.now(); log('checkout.create', p); return { id, url: 'https://checkout.stripe.test/c/' + id }; },
    retrieve: async (id) => { log('checkout.retrieve', id); const s = rd(); if (!s.sessions[id]) throw new Error('no session ' + id); return s.sessions[id]; },
  } },
  billingPortal: { sessions: { create: async (p) => { log('portal.create', p); return { url: 'https://billing.stripe.test/p/x' }; } } },
};
const root = process.env.BACKEND_BUILD;
require(path.join(root, 'billing/stripe.client.js')).setStripeClientForTests(fake);
