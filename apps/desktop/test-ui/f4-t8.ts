// personal workspace on C: retention + Keep history longer (Free / Pro), open-external log
import './f4-env';
import fs from 'node:fs';
import { connect, shot, sleep, evalp, dialogText, openPanelFromLine, closeAll, SCRATCH, st, volt, switchWs2, clickLeaf } from './f4-lib';
import { setSub } from './f8-lib';
(async () => { const s = st(); const p = (await connect('C')).page;
  const wl: any = (await volt(p, 'workspace:list')).v; const pw = wl.personal[0] ?? (await volt(p, 'workspace:create', { name: 'Solo WS' })).v; await sleep(2500); console.log('personal', pw.name, pw.id);
  console.log('switch', await switchWs2(p, pw.name)); 
  let reqs: any[] = (await volt(p, 'apiRequest:list', { workspaceId: pw.id })).v;
  if (!reqs.length) { await volt(p, 'apiRequest:create', { workspaceId: pw.id, collectionId: null, name: 'Solo req', method: 'GET', url: 'https://x.test/a' }); await volt(p, 'sync:force', {}); await sleep(3000); reqs = (await volt(p, 'apiRequest:list', { workspaceId: pw.id })).v; }
  await p.evaluate(`[...document.querySelectorAll('*')].filter(x=>x.children.length===0&&x.textContent.trim()==='Solo req').forEach(x=>x.click())`); await sleep(800);
  console.log('line', await evalp(p, `[...document.querySelectorAll('button')].find(x=>/Last edited by/.test(x.innerText))?.innerText.replace(/\\n/g,'')`));
  for (const plan of ['FREE', 'PRO']) {
    setSub({ user: s.C.id }, { plan, status: 'ACTIVE', paid: plan === 'PRO' }); await sleep(400); await volt(p, 'sync:force', {}); await sleep(2500);
    await openPanelFromLine(p); const t = await dialogText(p); console.log(plan, t.split('\n').filter((l) => /kept|Keep|Upgrade|Manage/.test(l)).join(' | ') || t.replace(/\n/g, ' | '));
    console.log('  btn title', await evalp(p, `[...document.querySelectorAll('[role=dialog] button')].find(b=>/Keep history/.test(b.innerText))?.title`)); await shot(p, `t8-${plan}`);
    await evalp(p, `[...document.querySelectorAll('[role=dialog] button')].find(b=>/Keep history/.test(b.innerText))?.click()`); await sleep(1500);
    console.log('  opens:', fs.existsSync(`${SCRATCH}/open-C.log`) ? fs.readFileSync(`${SCRATCH}/open-C.log`, 'utf8').trim().split('\n').slice(-1)[0].replace(/handoff.*/, 'handoff…') : 'none');
    await closeAll(p); await sleep(300); }
  process.exit(0); })();
