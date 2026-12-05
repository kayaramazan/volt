'use client';

import { chainDemo, chainTotalMs, type ChainStep } from '@/content/demos';
import { CheckCircle, MethodTag, PauseButton, Spinner, VarText, WindowFrame } from './parts';
import { useTimeline } from './useTimeline';

// Timeline: 0 idle · 1 run pressed · then per node a "running" and a "done"
// step (done also sends the extracted value along the next connection).
const DURATIONS = [1600, 600, 1000, 1100, 1000, 1100, 1000, 3600];
const FINAL = DURATIONS.length - 1;

type NodeState = 'idle' | 'queued' | 'running' | 'success';

function nodeState(i: number, step: number): NodeState {
  if (step === 0) return 'idle';
  const runAt = 2 + 2 * i;
  if (step < runAt) return 'queued';
  if (step === runAt) return 'running';
  return 'success';
}

/** Value travelling along connection i (from node i to node i + 1). */
function chipState(i: number, step: number): 'hidden' | 'moving' | 'landed' {
  const sentAt = 3 + 2 * i;
  if (step === sentAt) return 'moving';
  if (step > sentAt) return 'landed';
  return 'hidden';
}

const border: Record<NodeState, string> = {
  idle: 'border-border',
  queued: 'border-border',
  running: 'border-accent',
  success: 'border-success/70',
};

// Same six stages as the app's node (Resolve, Pre-script, Request,
// Post-script, Tests, Extract). These steps have no scripts or tests.
const STAGES = ['prepare', 'preScript', 'request', 'postScript', 'tests', 'extract'] as const;

function stageClass(stage: (typeof STAGES)[number], node: ChainStep, state: NodeState): string {
  const applies = stage === 'prepare' || stage === 'request' || (stage === 'extract' && !!node.extract);
  if (state === 'idle') return 'bg-border/60';
  if (!applies) return 'bg-border/40';
  if (state === 'queued') return 'bg-border';
  if (state === 'success') return 'bg-success';
  // running
  if (stage === 'prepare') return 'bg-success';
  if (stage === 'request') return 'bg-accent animate-pulse';
  return 'bg-border';
}

function statusColor(code: number) {
  return code < 300 ? 'text-success' : code < 400 ? 'text-info' : 'text-error';
}

function Node({ node, index, state, flash }: { node: ChainStep; index: number; state: NodeState; flash?: string }) {
  return (
    <div
      className={`w-full rounded-xl border bg-bg-elevated shadow-[0_8px_30px_rgba(0,0,0,0.35)] transition-colors duration-300 lg:w-[230px] xl:w-[250px] ${border[state]}`}
    >
      <div className="flex items-center gap-2 px-3 pt-2.5 text-[12px]">
        <span className="flex h-[18px] w-[18px] flex-shrink-0 items-center justify-center rounded-full bg-border font-mono text-[10px] text-text-muted">
          {index + 1}
        </span>
        <MethodTag method={node.method} className="text-[10.5px]" />
        <span className="min-w-0 flex-1 truncate font-medium text-text">{node.name}</span>
        {state === 'running' && <Spinner className="h-3.5 w-3.5 flex-shrink-0 text-accent" />}
        {state === 'success' && <CheckCircle className="h-3.5 w-3.5 flex-shrink-0 text-success" />}
      </div>
      <div className="truncate px-3 pt-0.5 font-mono text-[10.5px] text-text-muted">
        <VarText text={node.url} flash={flash} />
      </div>
      <div className="mt-2.5 flex gap-1 px-3">
        {STAGES.map((s) => (
          <div key={s} className={`h-1 flex-1 rounded-full transition-colors duration-300 ${stageClass(s, node, state)}`} />
        ))}
      </div>
      <div className="flex min-h-[34px] items-center gap-2 px-3 py-2 text-[11px]">
        {state === 'idle' &&
          (node.extract ? (
            <span className="rounded bg-accent/10 px-1.5 py-0.5 font-mono text-[10px] text-accent">{node.extract.variable}</span>
          ) : (
            <span className="text-text-muted">Not run yet</span>
          ))}
        {state === 'queued' && <span className="text-text-muted">Waiting…</span>}
        {state === 'running' && <span className="text-accent">Request…</span>}
        {state === 'success' && (
          <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-text-muted">
              <span className={`font-mono font-semibold ${statusColor(node.status)}`}>{node.status}</span>
              <span className="tabular-nums">{node.ms} ms</span>
            </span>
            {node.extract && <span className="truncate font-mono text-[10px] text-accent">→ {node.extract.variable}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * A connection between two nodes: horizontal from lg up, vertical below.
 * While a value is being passed on, a dot runs along the line and the
 * variable name shows next to it.
 */
function Connector({ chip, state }: { chip?: string; state: 'hidden' | 'moving' | 'landed' }) {
  const travelled = state !== 'hidden';
  const showing = state === 'moving';
  return (
    <div className="relative h-14 w-px flex-shrink-0 bg-neutral-600 lg:h-px lg:w-24 xl:w-28">
      {/* arrow head */}
      <span className="absolute -bottom-px left-1/2 h-0 w-0 -translate-x-1/2 border-x-[4px] border-t-[6px] border-x-transparent border-t-neutral-500 lg:hidden" />
      <span className="absolute -right-px top-1/2 hidden h-0 w-0 -translate-y-1/2 border-y-[4px] border-l-[6px] border-y-transparent border-l-neutral-500 lg:block" />
      {chip && (
        <>
          <span
            className={`absolute left-[calc(50%+12px)] top-1/2 -translate-y-1/2 whitespace-nowrap rounded-md border border-accent-border bg-accent-bg px-1.5 py-0.5 font-mono text-[10px] text-accent transition-opacity lg:left-1/2 lg:top-auto lg:bottom-[9px] lg:-translate-x-1/2 lg:translate-y-0 ${
              showing ? 'opacity-100 duration-200' : 'opacity-0 duration-500'
            }`}
          >
            {`{{${chip}}}`}
          </span>
          <div
            className={`absolute inset-0 transition-transform ease-in-out ${
              travelled ? 'translate-y-full duration-700 lg:translate-x-full lg:translate-y-0' : 'duration-0'
            }`}
          >
            <span
              className={`absolute left-1/2 top-0 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent shadow-[0_0_10px_3px_rgba(250,204,21,0.55)] transition-opacity lg:left-0 lg:top-1/2 ${
                showing ? 'opacity-100 duration-150' : 'opacity-0 duration-300'
              }`}
            />
          </div>
        </>
      )}
    </div>
  );
}

function Toggle({ label }: { label: string }) {
  return (
    <span className="hidden items-center gap-2 text-[12px] text-text-muted lg:flex">
      <span className="relative h-[16px] w-[28px] rounded-full bg-accent">
        <span className="absolute right-[2px] top-[2px] h-3 w-3 rounded-full bg-bg" />
      </span>
      {label}
    </span>
  );
}

export function ChainDemo() {
  const { ref, step, animated, paused, toggle } = useTimeline(DURATIONS, FINAL);
  const steps = chainDemo.steps;
  const running = step >= 1 && step < FINAL;
  // The value sent along connection 0 lands in node 1's URL.
  const flash = step === 4 ? steps[0]?.extract?.variable : undefined;

  return (
    <figure ref={ref} data-paused={paused || undefined} className="demo mx-auto w-full max-w-[1080px]">
      <div
        role="img"
        aria-label={`A request chain named ${chainDemo.name} with ${steps.length} requests: ${steps
          .map((s) => `${s.method} ${s.name}`)
          .join(', then ')}. Run chain sends them in order; ${steps
          .filter((s) => s.extract)
          .map((s) => `${s.name} passes ${s.extract?.variable} to the next request`)
          .join(', ')}. All ${steps.length} succeed in ${chainTotalMs} ms.`}
      >
        <WindowFrame title={`${chainDemo.workspace} · ${chainDemo.environment}`}>
          <div aria-hidden="true">
            <div className="flex items-center gap-3 border-b border-border px-4 py-2.5">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#FACC15" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4" width="7" height="6" rx="1.5" />
                <rect x="14" y="14" width="7" height="6" rx="1.5" />
                <path d="M10 7h4a3 3 0 0 1 3 3v4" />
              </svg>
              <span className="truncate text-[14px] font-semibold">{chainDemo.name}</span>
              <span className="hidden rounded-md bg-border px-2 py-0.5 text-[11px] text-text-muted sm:inline">
                {steps.length} requests
              </span>
              <span className="mx-1 hidden h-4 w-px bg-border lg:block" />
              <Toggle label="Stop on failure" />
              <Toggle label="4xx/5xx = fail" />
              <span className="flex-grow" />
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[13px] font-semibold transition duration-200 ${
                  running ? 'border border-border bg-bg text-text' : 'bg-accent text-bg'
                } ${step === 1 ? 'scale-95' : 'scale-100'}`}
              >
                {running ? (
                  <>
                    <span className="h-2.5 w-2.5 rounded-[2px] bg-text" />
                    Stop
                  </>
                ) : (
                  <>
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M6 4v16l14-8z" />
                    </svg>
                    Run chain
                  </>
                )}
              </span>
            </div>
            <div className="flex min-h-[300px] items-center justify-center bg-bg px-6 py-10 [background-image:radial-gradient(#262626_1px,transparent_1px)] [background-size:18px_18px] lg:min-h-[260px]">
              <div className="flex w-full max-w-[340px] flex-col items-center lg:w-auto lg:max-w-none lg:flex-row">
                {steps.map((s, i) => (
                  <div key={s.name} className="contents">
                    <Node node={s} index={i} state={nodeState(i, step)} flash={i === 1 ? flash : undefined} />
                    {i < steps.length - 1 && <Connector chip={s.extract?.variable} state={chipState(i, step)} />}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </WindowFrame>
      </div>
      {/* Space is kept even without the button so nothing shifts when it appears. */}
      <div className="mt-3 flex min-h-[44px] justify-end">
        {animated && <PauseButton paused={paused} onClick={toggle} label="chain animation" />}
      </div>
    </figure>
  );
}
