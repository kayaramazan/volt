// F5 entry points (docs/decisions/F5-ui.md sections 1-3): the small stubs that
// stay mounted. They import no dialog code: the comments and notifications
// dialogs are lazy chunks (CommentsDialog, NotificationsDialog) mounted by
// App only while open. Nothing renders, fetches or listens when the workspace
// has no collaboration (signed out, personal, old backend); the avatar group
// renders only while someone else has the row open, and only then loads the
// member names (cached 5 minutes).

import { useEffect } from 'react';
import { Bell, Lock, MessageSquare, User } from 'lucide-react';

import { Button } from '@/components/ui/Button';
import { useAuthStatus } from '@/hooks/useData';
import { useCollabAvailability, useMembers, useWorkspaceRole } from '@/hooks/useCollab';
import { avatarSplit, badgeText, bellLabel, initialOf, presenceSentence, presenceUsers } from '@/lib/collab';
import type { CollabTable } from '@/lib/collab-types';
import { selectBellVisible, useCollab } from '@/stores/collab';
import { useModals } from '@/stores/modals';
import { useSelection } from '@/stores/selection';
import { cn } from '@/lib/util';

const EMPTY_IDS: readonly string[] = [];

/** Viewers (user ids) of a row of this workspace; a stable empty array when none. */
function useViewers(workspaceId: string | null | undefined, rowId: string | null | undefined): readonly string[] {
  return useCollab((s) => (rowId && s.presence.workspaceId === workspaceId ? (s.presence.byRow[rowId] ?? EMPTY_IDS) : EMPTY_IDS));
}

/** Initial circles (max 3, then "+N") with the sentence as tooltip and label. */
export function PresenceGroup({
  workspaceId,
  rowId,
  what,
}: {
  workspaceId: string | null | undefined;
  rowId: string | null | undefined;
  what: 'request' | 'folder';
}) {
  const ids = useViewers(workspaceId, rowId);
  if (ids.length === 0) return null; // nobody else: nothing rendered
  return <PresenceAvatars workspaceId={workspaceId!} ids={ids} what={what} />;
}

function PresenceAvatars({ workspaceId, ids, what }: { workspaceId: string; ids: readonly string[]; what: 'request' | 'folder' }) {
  const { data: members } = useMembers(workspaceId, true);
  const role = useWorkspaceRole(workspaceId);
  const users = presenceUsers(ids, members);
  const { shown, more } = avatarSplit(users);
  const sentence = presenceSentence(users, what, role !== 'VIEWER');
  return (
    <button
      type="button"
      title={sentence}
      aria-label={sentence}
      className="flex shrink-0 items-center rounded px-1 py-0.5 hover:bg-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <span className="flex -space-x-1.5">
        {shown.map((u) => (
          <span
            key={u.id}
            aria-hidden="true"
            className="flex h-5 w-5 items-center justify-center rounded-full border border-bg-elevated bg-accent/20 text-[10px] font-semibold text-text"
          >
            {u.name ? initialOf(u.name) : <User size={10} />}
          </span>
        ))}
        {more > 0 && (
          <span
            aria-hidden="true"
            className="flex h-5 min-w-5 items-center justify-center rounded-full border border-bg-elevated bg-bg px-1 text-[10px] text-text-muted"
          >
            +{more}
          </span>
        )}
      </span>
    </button>
  );
}

/** Comments button: icon, a lock where the plan has no comments. Hidden signed out / without server support. */
export function CommentsButton({
  workspaceId,
  table,
  rowId,
  name,
  className,
  disabledReason,
}: {
  workspaceId: string | null | undefined;
  table: CollabTable;
  rowId: string;
  name: string;
  className?: string;
  /** Set when the row cannot have comments yet (never pushed): button disabled, text as tooltip. */
  disabledReason?: string;
}) {
  const { on, gated } = useCollabAvailability(workspaceId);
  const { open } = useModals();
  if (!workspaceId || (!on && !gated)) return null;
  return (
    <Button
      size="sm"
      variant="ghost"
      className={cn('shrink-0', className)}
      disabled={!!disabledReason && !gated}
      onClick={() => open({ kind: 'comments', workspaceId, table, rowId, name })}
      aria-label={gated ? 'Comments (Business plan)' : 'Comments'}
      title={gated ? 'Comments are available on the Business plan.' : (disabledReason ?? 'Comments')}
    >
      {gated ? <Lock size={12} /> : <MessageSquare size={12} />}
      <span className="text-xs max-sm:sr-only">Comments</span>
    </Button>
  );
}

/** Never pushed (revision 0): the server has no such row yet, so it can't be commented on. */
export function isRequestSynced(remoteRevision: string | undefined): boolean {
  return remoteRevision === undefined || Number(remoteRevision) > 0;
}

/** Right end of the request name row: avatars of teammates on this request, then Comments. */
export function RequestCollabBar({ requestId, name, synced = true }: { requestId: string; name: string; synced?: boolean }) {
  const workspaceId = useSelection((s) => s.workspaceId);
  const { on, gated } = useCollabAvailability(workspaceId);
  const setRow = useCollab((s) => s.setRow);
  useEffect(() => {
    if (!on) return;
    setRow('tab', requestId);
    return () => setRow('tab', null);
  }, [on, requestId, setRow]);
  if (!on && !gated) return null;
  return (
    <div className="flex shrink-0 items-center gap-1">
      {on && <PresenceGroup workspaceId={workspaceId} rowId={requestId} what="request" />}
      <CommentsButton
        workspaceId={workspaceId}
        table="request"
        rowId={requestId}
        name={name}
        disabledReason={synced ? undefined : 'Sync this request to comment'}
      />
    </div>
  );
}

/** Folder settings modal header: avatars of teammates who have this folder open, and Comments. */
export function FolderCollabBar({ workspaceId, collectionId, name }: { workspaceId: string; collectionId: string; name: string }) {
  const { on, gated } = useCollabAvailability(workspaceId);
  const setRow = useCollab((s) => s.setRow);
  useEffect(() => {
    if (!on) return;
    setRow('folder', collectionId);
    return () => setRow('folder', null);
  }, [on, collectionId, setRow]);
  if (!on && !gated) return null;
  return (
    <span className="ml-auto inline-flex items-center gap-1">
      {on && <PresenceGroup workspaceId={workspaceId} rowId={collectionId} what="folder" />}
      <CommentsButton workspaceId={workspaceId} table="collection" rowId={collectionId} name={name} />
    </span>
  );
}

/** Top bar bell with the unread pill. Hidden signed out and when the server has no notifications. */
export function NotificationsBell() {
  const { data: auth } = useAuthStatus();
  const available = useCollab(selectBellVisible);
  const unread = useCollab((s) => s.unread);
  const { open } = useModals();
  if (!auth?.loggedIn || !available) return null;
  const label = bellLabel(unread);
  const badge = badgeText(unread);
  return (
    <Button size="sm" variant="ghost" onClick={() => open({ kind: 'notifications' })} aria-label={label} title={label} className="relative">
      <Bell size={13} />
      {badge && (
        <span
          aria-hidden="true"
          className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-accent px-1 text-[9px] font-semibold text-bg"
        >
          {badge}
        </span>
      )}
      {/* One polite announcement per applied batch (the label changes only then). */}
      <span className="sr-only" aria-live="polite">
        {unread > 0 ? label : ''}
      </span>
    </Button>
  );
}
