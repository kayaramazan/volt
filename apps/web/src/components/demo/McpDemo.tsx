'use client';

import { useEffect, useState } from 'react';
import { chainDemo, mcpCalls, mcpDemo } from '@/content/demos';
import { MethodTag, PauseButton, Spinner, VarText, WindowFrame } from './parts';
import { useTimeline } from './useTimeline';

// Timeline:
//  0 empty prompt · 1 prompt typed · 2 agent's plan · 3 create_collection
//  4-7 create_request × 4 · 8 send_request (pending) · 9 response
//  10 create_chain (opens the chain tab) · 11 done (final frame)
const DURATIONS = [900, 2600, 900, 900, 550, 550, 550, 550, 800, 1300, 1100, 4200];
const FINAL = DURATIONS.length - 1;
const FIRST_REQUEST_STEP = 4;
const SEND_STEP = 8;
const RESPONSE_STEP = 9;
const CHAIN_STEP = 10;

/** Step at which call k appears in the agent's log. */
function callStep(k: number): number {
  const tool = mcpCalls[k]?.tool;
  if (tool === 'create_collection') return 3;
  if (tool === 'create_request') return FIRST_REQUEST_STEP + (k - 1);
  if (tool === 'send_request') return SEND_STEP;
  return CHAIN_STEP;
}

function Typewriter({ text, active }: { text: string; active: boolean }) {
  const [count, setCount] = useState(text.length);
  useEffect(() => {
    if (!active) {
      setCount(text.length);
      return;
    }
    setCount(0);
    const perChar = Math.max(12, Math.floor(2000 / text.length));
    const id = window.setInterval(() => {
      setCount((c) => {
        if (c >= text.length) {
          window.clearInterval(id);
          return c;
        }
        return c + 1;
      });
    }, perChar);
    return () => window.clearInterval(id);
  }, [active, text]);
  return (
    <>
      {text.slice(0, count)}
      {active && count < text.length && <span className="ml-px inline-block h-[1.05em] w-[7px] translate-y-[2px] bg-text-soft" />}
    </>
  );
}

function AgentPane({ step }: { step: number }) {
  return (
    <div className="flex h-full flex-col overflow-hidden rounded-[14px] border border-border bg-[#0C0C0C] text-left shadow-[0_40px_120px_rgba(0,0,0,0.6)]">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#A3A3A3" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="m4 17 6-6-6-6" />
          <path d="M12 19h8" />
        </svg>
        <span className="text-[13px] text-text-muted">Your agent</span>
        <span className="flex-grow" />
        <span className="font-mono text-[11px] text-text-muted">mcp: chita</span>
      </div>
      <div className="flex min-h-[440px] flex-col gap-2.5 p-4 font-mono text-[12.5px] leading-[1.6] sm:min-h-[340px]">
        <div className="flex gap-2">
          <span className="text-accent">›</span>
          <span className="text-text">
            {step >= 1 ? (
              <Typewriter text={mcpDemo.prompt} active={step === 1} />
            ) : (
              <span className="inline-block h-[1.05em] w-[7px] translate-y-[2px] animate-pulse bg-text-soft" />
            )}
          </span>
        </div>
        {step >= 2 && <p className="text-text-soft">{mcpDemo.plan}</p>}
        <ul className="flex flex-col gap-1">
          {mcpCalls.map((c, k) => {
            const at = callStep(k);
            if (step < at) return null;
            const pending = c.tool === 'send_request' && step < RESPONSE_STEP;
            return (
              <li key={k} className="flex animate-[demo-in_250ms_ease-out] items-baseline gap-x-2 whitespace-nowrap">
                <span className="text-success">⏺</span>
                <span className="hidden text-text-muted sm:inline">chita ·</span>
                <span className="text-info">{c.tool}</span>
                <span className="min-w-0 flex-1 truncate text-text-muted">{c.args}</span>
                <span className="flex-shrink-0 pl-2 text-[11.5px]">
                  {pending ? (
                    <Spinner className="inline h-3 w-3 text-accent" />
                  ) : (
                    <span className={c.tool === 'send_request' ? 'text-success' : 'text-text-muted'}>✓ {c.result}</span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        {step >= FINAL && <p className="animate-[demo-in_250ms_ease-out] text-text-soft">{mcpDemo.done}</p>}
      </div>
    </div>
  );
}

function VoltPane({ step }: { step: number }) {
  const active = step >= 3;
  const chainOpen = step >= CHAIN_STEP;
  const requestOpen = step >= SEND_STEP;
  const responded = step >= RESPONSE_STEP;
  const list = mcpDemo.requests[0]!;

  return (
    <WindowFrame title={`${mcpDemo.workspace} · Production`} className="h-full">
      <div className="flex items-center gap-3 border-b border-border px-3 py-2 text-[12px]">
        <span className="font-semibold">Chita</span>
        <span className="flex-grow" />
        <span className={`inline-flex items-center gap-1.5 transition-colors ${active ? 'text-text' : 'text-text-muted'}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${active ? 'animate-pulse bg-success' : 'bg-neutral-600'}`} />
          MCP
        </span>
      </div>
      <div className="flex sm:min-h-[340px]">
        {/* Sidebar */}
        <div className="min-h-[220px] w-full shrink-0 border-border px-2 py-3 text-[12.5px] sm:min-h-0 sm:w-[190px] sm:border-r">
          <div className="mb-2 flex gap-3 border-b border-border px-2 pb-2 text-[11.5px] text-text-muted">
            <span className="text-text">Collections</span>
            <span>History</span>
            <span>Chains</span>
          </div>
          {step < 3 && <p className="px-2 py-1.5 text-text-muted">No collections yet</p>}
          {step >= 3 && (
            <div className={`flex items-center gap-2 rounded-md px-2 py-1.5 font-medium transition-colors duration-700 ${step === 3 ? 'bg-accent/15' : ''}`}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#FACC15" strokeWidth="1.8" strokeLinejoin="round">
                <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
              </svg>
              {mcpDemo.collection}
            </div>
          )}
          {mcpDemo.requests.map((r, i) => {
            const at = FIRST_REQUEST_STEP + i;
            if (step < at) return null;
            const selected = requestOpen && !chainOpen && i === 0;
            return (
              <div
                key={r.name}
                className={`flex animate-[demo-in_250ms_ease-out] gap-2 rounded-md py-1.5 pl-6 pr-2 transition-colors duration-700 ${
                  step === at ? 'bg-accent/15' : selected ? 'bg-border' : ''
                }`}
              >
                <MethodTag method={r.method} className="w-[34px] text-[10.5px]" />
                <span className={selected ? 'text-text' : 'text-text-muted'}>{r.name}</span>
              </div>
            );
          })}
        </div>

        {/* Main area (hidden on phones: the agent pane and sidebar tell the story) */}
        <div className="hidden min-w-0 flex-1 flex-col sm:flex">
          <div className="flex h-[34px] items-end gap-1 border-b border-border px-2 text-[11.5px]">
            {requestOpen && (
              <span className={`flex items-center gap-1.5 rounded-t-md px-2.5 py-1.5 ${chainOpen ? 'text-text-muted' : 'bg-bg-subtle text-text'}`}>
                <MethodTag method={list.method} className="text-[10px]" />
                {list.name}
              </span>
            )}
            {chainOpen && (
              <span className="flex animate-[demo-in_250ms_ease-out] items-center gap-1.5 rounded-t-md bg-bg-subtle px-2.5 py-1.5 text-text">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#FACC15" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="4" width="7" height="6" rx="1.5" />
                  <rect x="14" y="14" width="7" height="6" rx="1.5" />
                  <path d="M10 7h4a3 3 0 0 1 3 3v4" />
                </svg>
                {chainDemo.name}
              </span>
            )}
          </div>

          {!requestOpen && (
            <div className="flex flex-1 items-center justify-center p-4 text-center text-[12.5px] text-text-muted">
              No open tabs
            </div>
          )}

          {requestOpen && !chainOpen && (
            <div className="flex flex-1 flex-col gap-3 p-3">
              <div className="flex items-center gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2 truncate rounded-md border border-border bg-bg px-2.5 py-1.5 font-mono text-[11.5px]">
                  <MethodTag method={list.method} />
                  <span className="truncate">
                    <VarText text={`${list.url}?status=open`} />
                  </span>
                </div>
                <span className="rounded-md bg-accent px-3 py-1.5 text-[12px] font-semibold text-bg">Send</span>
              </div>
              <div className="flex gap-3 border-b border-border pb-2 font-mono text-[11px] text-text-muted">
                {responded ? (
                  <>
                    <span className="text-success">{mcpDemo.response.text}</span>
                    <span>{mcpDemo.response.ms} ms</span>
                    <span>{mcpDemo.response.size}</span>
                  </>
                ) : (
                  <span className="flex items-center gap-1.5 text-accent">
                    <Spinner className="h-3 w-3" /> Sending…
                  </span>
                )}
              </div>
              {responded && (
                <pre className="m-0 animate-[demo-in_300ms_ease-out] overflow-hidden font-mono text-[11.5px] leading-[1.7] text-text-muted">
                  {'{\n  '}
                  <span className="text-info">&quot;data&quot;</span>
                  {': [\n    { '}
                  <span className="text-info">&quot;id&quot;</span>: <span className="text-success">&quot;inv_1001&quot;</span>
                  {', '}
                  <span className="text-info">&quot;status&quot;</span>: <span className="text-success">&quot;open&quot;</span>
                  {' },\n    { '}
                  <span className="text-info">&quot;id&quot;</span>: <span className="text-success">&quot;inv_1002&quot;</span>
                  {', '}
                  <span className="text-info">&quot;status&quot;</span>: <span className="text-success">&quot;open&quot;</span>
                  {' }\n  ],\n  '}
                  <span className="text-info">&quot;has_more&quot;</span>: <span className="text-violet">false</span>
                  {'\n}'}
                </pre>
              )}
            </div>
          )}

          {chainOpen && (
            <div className="flex flex-1 items-center justify-center overflow-hidden bg-bg p-2 [background-image:radial-gradient(#262626_1px,transparent_1px)] [background-size:16px_16px]">
              <div className="flex animate-[demo-in_300ms_ease-out] items-center">
                {chainDemo.steps.map((s, i) => (
                  <div key={s.name} className="flex items-center">
                    <div className="rounded-lg border border-border bg-bg-elevated px-1.5 py-1 text-[10px]">
                      <div className="flex items-center gap-1.5 whitespace-nowrap">
                        <MethodTag method={s.method} className="text-[9.5px]" />
                        <span>{s.name}</span>
                      </div>
                      <div className="mt-0.5 text-[9.5px] text-text-muted">Not run yet</div>
                    </div>
                    {i < chainDemo.steps.length - 1 && <span className="h-px w-2.5 bg-neutral-600 xl:w-5" />}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </WindowFrame>
  );
}

/** `startEmpty`: for a demo that is on screen at load (the hero); see useTimeline. */
export function McpDemo({ startEmpty = false }: { startEmpty?: boolean }) {
  const { ref, step, animated, paused, toggle } = useTimeline(DURATIONS, FINAL, {
    initialStep: startEmpty ? 0 : FINAL,
  });
  return (
    <figure ref={ref} data-paused={paused || undefined} className="demo mx-auto w-full max-w-[1080px]">
      <div
        role="img"
        aria-label={`An AI agent connected to Chita over MCP. Asked to "${mcpDemo.prompt}", it calls ${mcpCalls
          .map((c) => c.tool)
          .filter((t, i, all) => all.indexOf(t) === i)
          .join(', ')}. In the Chita window the ${mcpDemo.collection} collection and its ${mcpDemo.requests.length} requests appear one by one, List invoices returns ${mcpDemo.response.text} in ${mcpDemo.response.ms} ms, and the ${chainDemo.name} chain opens.`}
        className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]"
      >
        <div aria-hidden="true">
          <AgentPane step={step} />
        </div>
        <div aria-hidden="true">
          <VoltPane step={step} />
        </div>
      </div>
      {/* Space is kept even without the button so nothing shifts when it appears. */}
      <div className="mt-3 flex min-h-[44px] justify-end">
        {animated && <PauseButton paused={paused} onClick={toggle} label="MCP animation" />}
      </div>
    </figure>
  );
}
