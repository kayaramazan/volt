import { state, api } from './f1-lib';
(async () => { const st = state(); const c = st.inv.code;
  for (const [n, v] of [['lower', c.toLowerCase()], ['upper', c.toUpperCase()], ['trim-encoded', encodeURIComponent('  ' + c + ' ')]] as const) {
    const r = await api('POST', `/teams/invite/${v}/accept`, st.B.token); console.log(n, r.status, JSON.stringify(r.body).slice(0, 120));
    if (r.status < 300) break; }
})();
