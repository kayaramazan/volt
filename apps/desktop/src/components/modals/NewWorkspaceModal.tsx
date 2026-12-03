import { lazy, Suspense, useState, type FormEvent } from 'react';

import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { useAuthStatus, useCreateWorkspace, useSyncStatus, useTeams, useWorkspaces } from '@/hooks/useData';
import { limitAction, limitErrorText, nearLimitText, parseVoltError, planStatusOf, scopeLimits, type PlanEntry } from '@/lib/plan';
import { writableTeams } from '@/lib/team-permissions';
import type { TeamSummary } from '@/lib/team-admin-types';
import { useModals } from '@/stores/modals';
import { useSelection } from '@/stores/selection';

// F8-07: limit error box (lazy plan module).
const LimitErrorBox = lazy(() => import('@/components/plan/PlanUi').then((m) => ({ default: m.LimitErrorBox })));

export function NewWorkspaceModal() {
  const { current, close } = useModals();
  const isOpen = current.kind === 'new-workspace';
  const [name, setName] = useState('');
  const [teamId, setTeamId] = useState('');
  const createWorkspace = useCreateWorkspace();
  // Shares the ['teams'] query with TeamsModal; fetched once when this modal
  // opens while signed in (a cached list is reused). Nothing runs when closed.
  const { data: authStatus } = useAuthStatus();
  const { data: teams } = useTeams(isOpen && !!authStatus?.loggedIn);
  const teamOptions = authStatus?.loggedIn
    ? writableTeams(teams as TeamSummary[] | undefined, authStatus.email)
    : [];
  const setWorkspaceId = useSelection((s) => s.setWorkspaceId);
  const [limitBox, setLimitBox] = useState<{ text: string; action: PlanEntry | null } | null>(null);
  // F8-07 near line: personal workspaces only (the desktop knows that count).
  const { data: syncStatus } = useSyncStatus();
  const { data: workspaces } = useWorkspaces();
  const account = planStatusOf(syncStatus)?.account ?? null;
  const personalMax = account ? scopeLimits({ kind: 'personal', plan: account.personal })?.workspaces : null;
  const personalUsed = (workspaces?.personal ?? []).filter((w) => !(w as { localOnly?: boolean }).localOnly).length;
  const near = isOpen && !teamId ? nearLimitText('workspaces', personalUsed, personalMax) : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setLimitBox(null);
    try {
      const result = await createWorkspace.mutateAsync({ name: name.trim(), ...(teamId ? { teamId } : {}) });
      if (result?.id) setWorkspaceId(result.id);
      setName('');
      setTeamId('');
      close();
    } catch (err) {
      // Hook already toasts other errors; keep the modal open so the user can retry.
      const e = parseVoltError(err);
      if (e.code === 'PLAN_LIMIT_EXCEEDED') {
        const scope = teamId ? 'company' : 'personal';
        setLimitBox({ text: limitErrorText(e.details, e.message, scope), action: limitAction(e.details?.limit, account, scope) });
      }
    }
  }

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(v) => {
        if (!v) {
          setLimitBox(null);
          close();
        }
      }}
      title="New workspace"
    >
      <form onSubmit={submit} className="space-y-3">
        <div>
          <label className="mb-1 block text-xs text-text-muted">Name</label>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="My API project"
            autoFocus
            required
          />
        </div>
        {teamOptions.length > 0 && (
          <div>
            <label className="mb-1 block text-xs text-text-muted">Team</label>
            <Select
              value={teamId}
              onChange={(e) => setTeamId(e.target.value)}
              options={[
                { value: '', label: 'Personal (only me)' },
                ...teamOptions.map((t) => ({ value: t.id, label: t.name })),
              ]}
              aria-label="Team"
              className="w-full"
            />
          </div>
        )}
        {near && <p className="text-[11px] text-text-muted">{near}</p>}
        {limitBox && (
          <Suspense fallback={null}>
            <LimitErrorBox text={limitBox.text} action={limitBox.action} />
          </Suspense>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            variant="ghost"
            type="button"
            onClick={() => {
              setLimitBox(null);
              close();
            }}
          >
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={!name.trim() || createWorkspace.isPending}>
            Create
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
