// F2-03: move a personal workspace into a team (owner/editor teams only).

import { useState } from 'react';

import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { useAuthStatus, useTeamAdmin, useTeams, useWorkspaces } from '@/hooks/useData';
import { useModals } from '@/stores/modals';
import { toast } from '@/stores/toasts';
import { teamAdminErrorMessage, writableTeams } from '@/lib/team-permissions';
import type { TeamSummary } from '@/lib/team-admin-types';

export function MoveWorkspaceModal() {
  const { current, close } = useModals();
  if (current.kind !== 'move-workspace') return null;
  return <MoveDialog workspaceId={current.workspaceId} onClose={close} />;
}

function MoveDialog({ workspaceId, onClose }: { workspaceId: string; onClose: () => void }) {
  const { data: authStatus } = useAuthStatus();
  const { data: teams } = useTeams(true);
  const { data: workspaces } = useWorkspaces();
  const admin = useTeamAdmin();
  const targets = writableTeams(teams as TeamSummary[] | undefined, authStatus?.email);
  const [picked, setPicked] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ws = workspaces?.personal.find((w) => w.id === workspaceId);
  const teamId = picked || (targets.length === 1 ? targets[0]!.id : '');

  async function run() {
    const team = targets.find((t) => t.id === teamId);
    if (!team) return;
    setError(null);
    try {
      await admin.mutateAsync({ op: 'moveWorkspace', workspaceId, teamId });
      toast.success(`Moved to ${team.name}.`);
      onClose();
    } catch (e) {
      // Nothing changed locally; the server message covers plan limits.
      setError(teamAdminErrorMessage(e, "Couldn't move the workspace. Try again."));
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()} title={`Move ${ws?.name ?? 'workspace'} to a team`}>
      <div className="space-y-3">
        {error && (
          <div className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-xs text-error">{error}</div>
        )}
        <div>
          <label className="mb-1 block text-xs text-text-muted">Team</label>
          <Select
            value={teamId}
            options={targets.map((t) => ({ value: t.id, label: t.name }))}
            placeholder="Choose a team"
            disabled={targets.length === 0}
            onChange={(e) => setPicked(e.target.value)}
            aria-label="Team"
            className="w-full"
          />
        </div>
        <p className="text-xs text-text-muted">
          Everyone in the team will see this workspace and its requests. Secret values stay on this device. This can't
          be undone.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!teamId || admin.isPending} onClick={run}>
            {admin.isPending ? 'Moving…' : 'Move'}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
