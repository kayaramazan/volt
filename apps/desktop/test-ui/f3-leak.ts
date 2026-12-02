// Retained-DOM investigation (F3 round 2): offline profile, one workspace with
// a collection "Col" holding a mock. Cycles the chain panel, the Globals
// modal and the mocks dialogs; reports DOM nodes / JS listeners after forced
// GC per cycle. LEAK_SNAPSHOT=<surface> also writes a heap snapshot after the
// cycles and prints retainer chains of detached DOM nodes.
// Usage: npx tsx test-ui/f3-leak.ts [cycles=40] [surface,...]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, processTree } from './launcher';
import { parseFootprintMB, roleOf } from './measure';
import type { Page, CDPSession } from 'playwright-core';

const SCRATCH = process.env.LEAK_SCRATCH ?? '/private/tmp/claude-501/-Users-ramazan-kaya-Downloads-volt/a9822829-e8ac-42d9-b77d-be99299c8aa1/scratchpad/leak';
const N = +(process.argv[2] ?? 40);
const ONLY = process.argv[3]?.split(',');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Handle-free wait: page.waitForSelector returns an ElementHandle that pins the element (and its subtree) in the DevTools console group, which itself looks like a DOM leak. */
async function waitFor(p: Page, sel: string, present = true) {
  if (process.env.LEAK_HANDLES) {
    // Reproduce the old measurement (handles never disposed).
    await p.waitForSelector(sel, { state: present ? 'attached' : 'detached', timeout: 5000 });
    return;
  }
  const h = await p.waitForFunction(([s, want]) => !!document.querySelector(s as string) === want, [sel, present] as const, { timeout: 5000 });
  await h.dispose();
}

let rootPid = 0;
/** Renderer physical footprint (macOS `footprint`, as measure.ts samples it), summed over renderer processes. */
function rendererMB(): number {
  if (!rootPid) return 0;
  let mb = 0;
  for (const r of processTree(rootPid).filter((x) => roleOf(x, rootPid) === 'renderer')) {
    try {
      mb += parseFootprintMB(execFileSync('footprint', ['-p', String(r.pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) ?? 0;
    } catch {
      /* exited */
    }
  }
  return +mb.toFixed(1);
}

async function counters(p: Page, cdp: CDPSession) {
  for (let i = 0; i < 3; i++) {
    await cdp.send('HeapProfiler.collectGarbage');
    await sleep(200);
  }
  const d = (await cdp.send('Memory.getDOMCounters')) as { nodes: number; jsEventListeners: number };
  const heap = ((await cdp.send('Runtime.getHeapUsage')) as { usedSize: number }).usedSize;
  return { nodes: d.nodes, listeners: d.jsEventListeners, heapMB: +(heap / 1048576).toFixed(2), rendererMB: rendererMB() };
}

async function openFolderMenu(p: Page) {
  await p.evaluate(() => {
    const bs = [...document.querySelectorAll('button[aria-label="More actions"]')] as HTMLElement[];
    const b = bs.find((x) => (x.closest('[class*="group"]') as HTMLElement | null)?.innerText.includes('Col')) ?? bs[0];
    b!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  });
  await waitFor(p, '[role=menuitem]');
}

const surfaces: Record<string, (p: Page) => Promise<void>> = {
  chain: async (p) => {
    const tog = () => p.evaluate(() => (document.querySelector('button[title="Request chain board"]') as HTMLElement).click());
    await tog();
    await waitFor(p, '.react-flow__pane');
    await sleep(250);
    await tog();
    await waitFor(p, '.react-flow__pane', false);
    await sleep(150);
  },
  globals: async (p) => {
    await p.evaluate(() => (document.querySelector('button[title^="Globals"]') as HTMLElement).click());
    await waitFor(p, '[role=dialog]');
    await sleep(250);
    await p.keyboard.press('Escape');
    await waitFor(p, '[role=dialog]', false);
    await sleep(150);
  },
  mocks: async (p) => {
    await openFolderMenu(p);
    await p.locator('[role=menuitem]').filter({ hasText: /^Mocks…/ }).first().evaluate((e: HTMLElement) => e.click());
    await waitFor(p, '[role=dialog]');
    await sleep(250);
    await p.keyboard.press('Escape');
    await waitFor(p, '[role=dialog]', false);
    await sleep(200);
    await p.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find((x) => /^Mocks/.test(x.innerText.trim()) && !/Mocks…/.test(x.innerText)) as HTMLElement;
      b.click();
    });
    await waitFor(p, '[role=dialog]');
    await sleep(250);
    await p.keyboard.press('Escape');
    await waitFor(p, '[role=dialog]', false);
    await sleep(150);
  },
};

async function snapshotTo(cdp: CDPSession, file: string) {
  const chunks: string[] = [];
  const on = (e: { chunk: string }) => chunks.push(e.chunk);
  cdp.on('HeapProfiler.addHeapSnapshotChunk', on);
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
  cdp.off('HeapProfiler.addHeapSnapshotChunk', on);
  fs.writeFileSync(file, chunks.join(''));
}

/** Heap snapshot -> retainer chains of a few detached DOM nodes. */
async function snapshot(cdp: CDPSession, file: string) {
  const chunks: string[] = [];
  const on = (e: { chunk: string }) => chunks.push(e.chunk);
  cdp.on('HeapProfiler.addHeapSnapshotChunk', on);
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
  cdp.off('HeapProfiler.addHeapSnapshotChunk', on);
  fs.writeFileSync(file, chunks.join(''));
  return analyze(file);
}

/** Count and self size per (type, name), for a before/after diff. */
export function histogram(file: string): Map<string, { n: number; size: number }> {
  const snap = JSON.parse(fs.readFileSync(file, 'utf8'));
  const m = snap.snapshot.meta;
  const NF = m.node_fields.length;
  const fType = m.node_fields.indexOf('type');
  const fName = m.node_fields.indexOf('name');
  const fSize = m.node_fields.indexOf('self_size');
  const types: string[] = m.node_types[fType];
  const out = new Map<string, { n: number; size: number }>();
  const nodes: number[] = snap.nodes;
  for (let i = 0; i < nodes.length; i += NF) {
    const t = types[nodes[i + fType]!]!;
    let name = String(snap.strings[nodes[i + fName]!]).slice(0, 80);
    if (t === 'string' || t === 'concatenated string' || t === 'sliced string') name = '(string)';
    if (t === 'number') name = '(number)';
    const k = `${t}:${name}`;
    const e = out.get(k) ?? { n: 0, size: 0 };
    e.n++;
    e.size += nodes[i + fSize]!;
    out.set(k, e);
  }
  return out;
}

export function analyze(file: string) {
  const snap = JSON.parse(fs.readFileSync(file, 'utf8'));
  const m = snap.snapshot.meta;
  const NF = m.node_fields.length;
  const EF = m.edge_fields.length;
  const nTypes: string[] = m.node_fields.indexOf('type') >= 0 ? m.node_types[m.node_fields.indexOf('type')] : [];
  const eTypes: string[] = m.edge_types[m.edge_fields.indexOf('type')];
  const fType = m.node_fields.indexOf('type');
  const fName = m.node_fields.indexOf('name');
  const fEdges = m.node_fields.indexOf('edge_count');
  const fDet = m.node_fields.indexOf('detachedness');
  const eType = m.edge_fields.indexOf('type');
  const eName = m.edge_fields.indexOf('name_or_index');
  const eTo = m.edge_fields.indexOf('to_node');
  const nodes: number[] = snap.nodes;
  const edges: number[] = snap.edges;
  const strings: string[] = snap.strings;
  const count = nodes.length / NF;
  const firstEdge = new Uint32Array(count + 1);
  for (let i = 0, e = 0; i < count; i++) {
    firstEdge[i] = e;
    e += nodes[i * NF + fEdges]! * EF;
  }
  firstEdge[count] = edges.length;
  const name = (i: number) => strings[nodes[i * NF + fName]!]!;
  const type = (i: number) => nTypes[nodes[i * NF + fType]!]!;
  const detached = (i: number) => (fDet >= 0 ? nodes[i * NF + fDet] === 2 : name(i).startsWith('Detached '));
  // Reverse edges.
  const rev: Array<Array<[number, string]>> = Array.from({ length: count }, () => []);
  for (let i = 0; i < count; i++) {
    for (let e = firstEdge[i]!; e < firstEdge[i + 1]!; e += EF) {
      const t = eTypes[edges[e + eType]!]!;
      if (t === 'weak' || t === 'shortcut') continue;
      const to = edges[e + eTo]! / NF;
      const en = t === 'element' || t === 'hidden' ? `[${edges[e + eName]}]` : strings[edges[e + eName]!]!;
      rev[to]!.push([i, `${t}:${en}`]);
    }
  }
  const det: number[] = [];
  const byName = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    if (type(i) === 'native' && detached(i)) {
      det.push(i);
      byName.set(name(i), (byName.get(name(i)) ?? 0) + 1);
    }
  }
  const top = [...byName.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
  // For detached nodes: walk retainers until a non-detached, non-native holder (BFS, short paths).
  const holders = new Map<string, number>();
  const examples = new Map<string, string>();
  const sample = det.filter((_, k) => k % Math.max(1, Math.floor(det.length / 300)) === 0);
  for (const start of sample) {
    const seen = new Set<number>([start]);
    let frontier: Array<{ n: number; path: string[] }> = [{ n: start, path: [] }];
    let found: string | null = null;
    for (let depth = 0; depth < 14 && frontier.length && !found; depth++) {
      const next: typeof frontier = [];
      for (const f of frontier) {
        for (const [r, en] of rev[f.n]!) {
          if (seen.has(r)) continue;
          seen.add(r);
          const isDom = type(r) === 'native' && (detached(r) || /^(Detached )?(HTML|SVG|Text|Comment|DocumentFragment|CSS|NodeList|Event)/.test(name(r)));
          const p = [...f.path, `${en} <- ${type(r)}:${name(r).slice(0, 60)}`];
          if (!isDom && !(type(r) === 'native' && /^(V8EventListener|InternalNode)/.test(name(r)))) {
            const key = `${en} <- ${type(r)}:${name(r).slice(0, 60)}`;
            found = key;
            holders.set(key, (holders.get(key) ?? 0) + 1);
            if (!examples.has(key)) {
              // Extend the example a few hops up for context.
              let cur = r;
              const ext: string[] = [];
              for (let k = 0; k < +(process.env.LEAK_HOPS ?? 6); k++) {
                const up = rev[cur]!.find(([x]) => !seen.has(x));
                if (!up) break;
                seen.add(up[0]);
                ext.push(`${up[1]} <- ${type(up[0])}:${name(up[0]).slice(0, 60)}`);
                cur = up[0];
              }
              examples.set(key, [name(start), ...p, ...ext].join('\n     '));
            }
            break;
          }
          next.push({ n: r, path: p });
        }
        if (found) break;
      }
      frontier = next;
    }
  }
  return { detached: det.length, top, holders: [...holders.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10), examples };
}

if (process.argv[1]?.endsWith('f3-leak.ts')) void (async () => {
  if (process.env.LEAK_ANALYZE) {
    const r = analyze(process.env.LEAK_ANALYZE);
    console.log(JSON.stringify({ detached: r.detached, top: r.top, holders: r.holders }, null, 1));
    for (const [k, v] of r.examples) console.log('---', k, '\n     ' + v);
    process.exit(0);
  }
  fs.mkdirSync(SCRATCH, { recursive: true });
  const ud = path.join(SCRATCH, `ud-${process.env.LEAK_TAG ?? 'head'}`);
  fs.rmSync(ud, { recursive: true, force: true });
  const app = await launch({ userDataDir: ud, ...(process.env.LEAK_APPDIR ? { appDir: process.env.LEAK_APPDIR } : {}), env: { VOLT_API_URL: 'http://127.0.0.1:9' } });
  rootPid = app.pid;
  const p = app.page;
  await p.evaluate(async () => {
    localStorage.setItem('volt:offline-skip', 'true');
    localStorage.setItem('volt:onboarded', 'true');
    const v = (window as unknown as { volt: Record<string, (i: unknown) => Promise<{ id: string; personal: Array<{ id: string }> }>> }).volt;
    const ws = await v['workspace:list']!({});
    const id = ws.personal[0]?.id ?? (await v['workspace:create']!({ name: 'P' })).id;
    const c = await v['collection:create']!({ workspaceId: id, parentId: null, name: 'Col' });
    await v['apiRequest:create']!({ workspaceId: id, collectionId: c.id, name: 'Req', method: 'GET', url: 'http://127.0.0.1:9/x' }).catch(() => undefined);
    await v['collection:update']!({
      id: c.id,
      mocks: [{ id: 'm1', name: 'Hello', method: 'GET', pathPattern: '/hello', enabled: true, status: 200, headers: [], contentType: 'application/json', body: '{"a":1}', delayMs: 0 }],
    });
  });
  await p.reload();
  await sleep(4000);
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('HeapProfiler.enable');
  // Warm-up: one cycle of each surface (first-use caches, lazy chunks).
  for (const [k, fn] of Object.entries(surfaces)) if (!ONLY || ONLY.includes(k)) for (let i = 0; i < 3; i++) await fn(p);
  const out: Record<string, unknown> = {};
  for (const [k, fn] of Object.entries(surfaces)) {
    if (ONLY && !ONLY.includes(k)) continue;
    const a = await counters(p, cdp);
    const diff = process.env.LEAK_DIFF === k;
    const fa = path.join(SCRATCH, `${k}-a.heapsnapshot`);
    if (diff) await snapshotTo(cdp, fa);
    const every = +(process.env.LEAK_EVERY ?? 0);
    for (let i = 0; i < N; i++) {
      await fn(p);
      if (every && (i + 1) % every === 0) console.log(`  ${k} @${i + 1}`, JSON.stringify(await counters(p, cdp)));
    }
    if (diff) {
      const fb = path.join(SCRATCH, `${k}-b.heapsnapshot`);
      await sleep(500);
      await snapshotTo(cdp, fb);
      const ha = histogram(fa);
      const hb = histogram(fb);
      const rows = [...hb.entries()]
        .map(([key, v]) => ({ key, dn: v.n - (ha.get(key)?.n ?? 0), ds: v.size - (ha.get(key)?.size ?? 0) }))
        .filter((r) => r.dn > 0)
        .sort((x, y) => y.ds - x.ds)
        .slice(0, 30);
      for (const r of rows) console.log(`  +${r.dn}\t+${(r.ds / 1024).toFixed(1)}KB\t${r.key}`);
    }
    await sleep(500);
    const b = await counters(p, cdp);
    const per = { nodes: +((b.nodes - a.nodes) / N).toFixed(1), listeners: +((b.listeners - a.listeners) / N).toFixed(1), heapKB: +(((b.heapMB - a.heapMB) * 1024) / N).toFixed(1) };
    out[k] = { start: a, end: b, perCycle: per };
    console.log(k.padEnd(8), JSON.stringify(a), '->', JSON.stringify(b), 'per cycle', JSON.stringify(per));
    if (process.env.LEAK_SNAPSHOT === k) {
      const file = path.join(SCRATCH, `${k}-${process.env.LEAK_TAG ?? 'head'}.heapsnapshot`);
      const r = await snapshot(cdp, file);
      console.log(JSON.stringify({ detached: r.detached, top: r.top, holders: r.holders }, null, 1));
      for (const [kk, v] of r.examples) console.log('---', kk, '\n     ' + v);
    }
  }
  fs.writeFileSync(path.join(SCRATCH, `result-${process.env.LEAK_TAG ?? 'head'}.json`), JSON.stringify(out, null, 1));
  await app.close();
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
