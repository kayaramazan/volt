// F8-07 plan UI (docs/decisions/F8-ui.md Part A). Loaded lazily, only when a
// plan surface applies: the Settings/Teams line for signed-in users with an
// `account`, a strip, a badge or a limit error box. No timer, listener or
// polling: everything renders from the sync status `plan` field and the local
// workspace list; dates are formatted once at render.

import { useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, ExternalLink, Lock, X } from 'lucide-react';
import { create } from 'zustand';

import { Button } from '@/components/ui/Button';
import { useAuthStatus, useSyncStatus, useWorkspaces } from '@/hooks/useData';
import {
  accountEntry,
  companyRow,
  findWorkspace,
  graceStripText,
  LEGACY_TEAM_ENTRY,
  LEGACY_TEAM_LINE,
  personalRow,
  planStatusOf,
  planStrips,
  PLAN_READ_ONLY_TOOLTIP,
  readOnlyStripText,
  refusalStripText,
  scopeEntry,
  stateSuffix,
  trialAccounts,
  trialToastText,
  workspaceScope,
  type PlanEntry,
} from '@/lib/plan';
import { toast } from '@/stores/toasts';

const OFFLINE_TIP = 'Connect to the internet to open your account.';

function useOffline(): boolean {
  const { data } = useSyncStatus();
  return (data as { state?: string } | undefined)?.state === 'offline';
}

/** Ghost button that opens the web account area signed in (handoff). */
export function OpenAccountButton({
  entry,
  className,
}: {
  entry: Extract<PlanEntry, { kind: 'button' }>;
  /** UI D6: full-contrast text on the warning strip background. */
  className?: string;
}) {
  const offline = useOffline();
  const [opening, setOpening] = useState(false);
  const open = async () => {
    setOpening(true);
    try {
      await window.volt.openAccount(entry.to);
    } catch {
      toast.error("Couldn't open your account. Try again.");
    } finally {
      setOpening(false);
    }
  };
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      disabled={opening || offline}
      className={className}
      title={offline ? OFFLINE_TIP : undefined}
      onClick={() => void open()}
    >
      <ExternalLink size={11} aria-hidden />
      {opening ? 'Opening…' : entry.label}
    </Button>
  );
}

export function EntryView({ entry }: { entry: PlanEntry | null }) {
  if (!entry) return null;
  if (entry.kind === 'note') return <span className="text-text-muted">{entry.text}</span>;
  return <OpenAccountButton entry={entry} />;
}

/** Lock + "Read-only" next to the workspace name (same shape as ViewerBadge). */
export function PlanReadOnlyBadge() {
  return (
    <span
      className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-border px-1.5 py-0.5 text-[11px] text-text-muted"
      title={PLAN_READ_ONLY_TOOLTIP}
      aria-label={PLAN_READ_ONLY_TOOLTIP}
      role="note"
    >
      <Lock size={12} aria-hidden />
      Read-only
    </span>
  );
}

// ─────────────────────────────────────────────────────────
// Settings "Plan" section and the Teams modal line (A1)
// ─────────────────────────────────────────────────────────

export function PlanSection() {
  const { data: syncStatus, isLoading } = useSyncStatus();
  const plan = planStatusOf(syncStatus);
  if (isLoading) {
    return <PlanShell><p className="text-text-muted">Loading plan…</p></PlanShell>;
  }
  const a = plan?.account;
  if (!a) return null; // old server or signed out: no section
  const personalSuffix = stateSuffix(a.personal);
  const company = companyRow(a);
  const companySuffix = a.company ? stateSuffix(a.company) : null;
  return (
    <PlanShell>
      <p className="text-text">
        {personalRow(a)}
        {personalSuffix && <span className="text-text-muted"> · {personalSuffix}</span>}
      </p>
      {company && (
        <p className="text-text">
          {company}
          {companySuffix && <span className="text-text-muted"> · {companySuffix}</span>}
        </p>
      )}
      <div className="pt-1">
        <EntryView entry={accountEntry(a)} />
      </div>
    </PlanShell>
  );
}

function PlanShell({ children }: { children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">Plan</h3>
      <div className="space-y-1 rounded-md border border-border bg-bg p-3 text-xs">{children}</div>
    </section>
  );
}

/**
 * Muted company line at the top of the Teams modal; nothing for individuals.
 * UI D4: an owner of a team without a company (legacy plan) gets a line and
 * the "Manage in browser" handoff, so the team can be upgraded.
 */
export function TeamsPlanLine({ ownsLegacyTeam = false }: { ownsLegacyTeam?: boolean }) {
  const { data: syncStatus } = useSyncStatus();
  const a = planStatusOf(syncStatus)?.account;
  const line = a ? companyRow(a) : null;
  if (a && !line && ownsLegacyTeam) {
    return (
      <div className="flex items-center gap-2 text-xs text-text-muted">
        <span className="flex-1">{LEGACY_TEAM_LINE}</span>
        <OpenAccountButton entry={LEGACY_TEAM_ENTRY} />
      </div>
    );
  }
  if (!a || !line) return null;
  const suffix = a.company ? stateSuffix(a.company) : null;
  return (
    <div className="flex items-center gap-2 text-xs text-text-muted">
      <span className="flex-1">
        {line}
        {suffix && ` · ${suffix}`}
      </span>
      <EntryView entry={accountEntry(a)} />
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// Limit error box (A2 "Hit")
// ─────────────────────────────────────────────────────────

export function LimitErrorBox({ text, action }: { text: string; action: PlanEntry | null }) {
  return (
    <div role="alert" className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-xs text-error">
      <p>{text}</p>
      {action && (
        <div className="mt-1.5">
          <EntryView entry={action} />
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// Workspace strips (A2 refusals, A3 read-only, A4 grace)
// ─────────────────────────────────────────────────────────

/** Dismissed strips, session memory only (hidden until the app restarts). */
const useDismissed = create<{ keys: ReadonlySet<string>; dismiss: (k: string) => void }>((set) => ({
  keys: new Set(),
  dismiss: (k) => set((s) => ({ keys: new Set(s.keys).add(k) })),
}));

function Strip({
  id,
  warning,
  text,
  entry,
}: {
  id: string;
  warning: boolean;
  text: string;
  entry: PlanEntry | null;
}) {
  const dismissed = useDismissed((s) => s.keys.has(id));
  const dismiss = useDismissed((s) => s.dismiss);
  if (dismissed) return null;
  return (
    <div
      role="status"
      className={
        warning
          ? 'flex items-center gap-2 border-b border-warning/40 bg-warning/10 px-3 py-1.5 text-xs text-text'
          : 'flex items-center gap-2 border-b border-border bg-bg-elevated px-3 py-1.5 text-xs text-text-muted'
      }
    >
      <AlertTriangle size={12} className={warning ? 'shrink-0 text-warning' : 'shrink-0'} aria-hidden />
      <span className="min-w-0 flex-1">{text}</span>
      {entry?.kind === 'button' && <OpenAccountButton entry={entry} className={warning ? 'shrink-0 text-text' : 'shrink-0'} />}
      <button
        type="button"
        onClick={() => dismiss(id)}
        className="rounded p-1 text-text-muted hover:bg-bg hover:text-text"
        aria-label="Dismiss"
        title="Dismiss"
      >
        <X size={12} />
      </button>
    </div>
  );
}

export function PlanStrips({ workspaceId }: { workspaceId: string }) {
  const { data: syncStatus } = useSyncStatus();
  const { data: workspaces } = useWorkspaces();
  const plan = planStatusOf(syncStatus);
  const a = plan?.account;
  const kinds = planStrips(plan, workspaces, workspaceId);
  if (!a || kinds.length === 0) return null;
  const scope = workspaceScope(a, findWorkspace(workspaces, workspaceId));
  const entry = scope ? scopeEntry(a, scope) : null;
  return (
    <>
      {kinds.map((k) => {
        if (k === 'readonly' && scope)
          return <Strip key={k} id={`ro:${workspaceId}`} warning text={readOnlyStripText(scope)} entry={entry} />;
        if (k === 'grace' && scope)
          return <Strip key={k} id={`grace:${workspaceId}`} warning text={graceStripText(scope)} entry={entry} />;
        if (k === 'refused') {
          const r = plan!.refused.find((x) => x.workspaceId === workspaceId)!;
          const canAct = entry?.kind === 'button';
          return (
            <Strip
              key={k}
              id={`refused:${workspaceId}`}
              warning={false}
              text={refusalStripText(r.count, r.limits, canAct)}
              entry={entry}
            />
          );
        }
        return null;
      })}
    </>
  );
}

// ─────────────────────────────────────────────────────────
// Trial toast (A4): once per device per account
// ─────────────────────────────────────────────────────────

const TRIAL_KEY = 'volt.plan.trialToast.';

export function TrialToastWatcher() {
  const { data: syncStatus } = useSyncStatus();
  const { data: auth } = useAuthStatus();
  const a = planStatusOf(syncStatus)?.account;
  const userKey = auth?.email ?? '';
  useEffect(() => {
    if (!a || !userKey) return;
    for (const t of trialAccounts(a, userKey)) {
      try {
        if (localStorage.getItem(TRIAL_KEY + t.key)) continue;
        localStorage.setItem(TRIAL_KEY + t.key, '1');
      } catch {
        continue; // storage unavailable: skip rather than repeat every refresh
      }
      toast.info(trialToastText(t.plan));
    }
  }, [a, userKey]);
  return null;
}
