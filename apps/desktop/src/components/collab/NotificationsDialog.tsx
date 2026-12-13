// F5-02 notifications list (docs/decisions/F5-ui.md section 2, F5.md "F5-02").
// Lazy chunk: App imports it with React.lazy only while the dialog is open.
//
// Resource rules: nothing is fetched until it opens; the first page (30, with
// pending invites) is one request; "Load more" adds a page by click, at most 3
// pages (90 rows) in component state, then a muted line. Item names are read
// from the local database for the rows on screen only. "Mark all as read" is
// one request; marking is blocked offline (no local queue). The unread number
// itself lives in main and is refreshed there after a read. No timer, no
// polling, no listener of its own.

import { useCallback, useEffect, useRef, useState } from 'react';
import { AtSign, Check, Globe, Loader2, MessageSquare, UserPlus, WifiOff } from 'lucide-react';

import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { useIsOffline } from '@/hooks/useCollab';
import {
  EMPTY_NOTIFICATIONS,
  NOTIFY_COPY,
  absoluteShort,
  addNotificationPage,
  canLoadMoreNotifications,
  firstNotificationPage,
  inviteText,
  markRead,
  notificationText,
  notificationsHidden,
  relativeShort,
  unreadIn,
  type NotificationPager,
} from '@/lib/collab';
import type { CollabErrorCode, CollabResult, NotificationItem, NotificationPage } from '@/lib/collab-types';
import { cn } from '@/lib/util';
import { voltApi } from '@/lib/volt-api';
import { useModals } from '@/stores/modals';
import { useSelection } from '@/stores/selection';
import { toast } from '@/stores/toasts';

let keyCounter = 0;

type Status = { kind: 'loading' } | { kind: 'idle' } | { kind: 'more' } | { kind: 'error'; code: CollabErrorCode };

/** Local name of the row a notification points at; null = gone (deleted or no access). */
type NameMap = Record<string, string | null>;

export default function NotificationsDialog() {
  const { current, close } = useModals();
  if (current.kind !== 'notifications') return null;
  return <NotificationsPanel onClose={close} />;
}

function NotificationsPanel({ onClose }: { onClose: () => void }) {
  const [pager, setPager] = useState<NotificationPager>(EMPTY_NOTIFICATIONS);
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  const [moreError, setMoreError] = useState(false);
  const [names, setNames] = useState<NameMap>({});
  const [busy, setBusy] = useState(false);
  const offline = useIsOffline();
  const keys = useRef(new Set<string>());
  const alive = useRef(true);
  const collectionNames = useRef(new Map<string, Map<string, string>>());

  useEffect(() => {
    alive.current = true;
    const live = keys.current;
    return () => {
      alive.current = false;
      for (const key of live) void window.volt.collab({ op: 'abort', key }).catch(() => undefined);
      live.clear();
    };
  }, []);

  const fetchPage = useCallback(async (before: string | null): Promise<CollabResult<NotificationPage> | null> => {
    const key = `notifications-${keyCounter++ % 100000}`;
    keys.current.add(key);
    try {
      const res = (await window.volt.collab({ op: 'notifications:list', key, before })) as CollabResult<NotificationPage>;
      return alive.current ? res : null;
    } catch {
      return alive.current ? { ok: false, code: 'ERROR' } : null;
    } finally {
      keys.current.delete(key);
    }
  }, []);

  const loadFirst = useCallback(async () => {
    setStatus({ kind: 'loading' });
    const res = await fetchPage(null);
    if (!res) return;
    if (!res.ok) {
      setStatus({ kind: 'error', code: res.code });
      return;
    }
    setPager(firstNotificationPage(res.data));
    setStatus({ kind: 'idle' });
  }, [fetchPage]);

  useEffect(() => {
    void loadFirst();
  }, [loadFirst]);

  const loadMore = async () => {
    if (!canLoadMoreNotifications(pager) || status.kind === 'more') return;
    setStatus({ kind: 'more' });
    setMoreError(false);
    const res = await fetchPage(pager.nextBefore);
    if (!res) return;
    if (!res.ok) setMoreError(true);
    else setPager((p) => addNotificationPage(p, res.data));
    setStatus({ kind: 'idle' });
  };

  // Names of the rows on screen, from the local database (no request).
  useEffect(() => {
    const missing = pager.items.filter((n) => !(`${n.table}:${n.rowId}` in names));
    if (missing.length === 0) return;
    let cancelled = false;
    void (async () => {
      const found: NameMap = {};
      for (const n of missing) {
        const key = `${n.table}:${n.rowId}`;
        try {
          if (n.table === 'request') {
            const r = (await voltApi['apiRequest:get']({ id: n.rowId })) as { name?: string; deletedAt?: number | null } | null;
            found[key] = r && !r.deletedAt && r.name ? r.name : null;
          } else {
            let map = collectionNames.current.get(n.workspace.id);
            if (!map) {
              const list = (await voltApi['collection:list']({ workspaceId: n.workspace.id })) as Array<{ id: string; name: string }>;
              map = new Map(list.map((c) => [c.id, c.name]));
              collectionNames.current.set(n.workspace.id, map);
            }
            found[key] = map.get(n.rowId) ?? null;
          }
        } catch {
          found[key] = null;
        }
      }
      if (!cancelled && alive.current) setNames((prev) => ({ ...prev, ...found }));
    })();
    return () => {
      cancelled = true;
    };
  }, [pager.items, names]);

  const mark = async (ids: string[] | 'all'): Promise<boolean> => {
    if (offline) return false;
    const call = ids === 'all' ? { op: 'notifications:read' as const, all: true } : { op: 'notifications:read' as const, ids };
    try {
      const res = (await window.volt.collab(call)) as CollabResult<unknown>;
      if (!alive.current) return false;
      if (res.ok) {
        setPager((p) => markRead(p, ids));
        return true;
      }
    } catch {
      /* falls through to the toast */
    }
    if (alive.current) toast.error(NOTIFY_COPY.markError);
    return false;
  };

  const markAll = async () => {
    setBusy(true);
    await mark('all');
    if (alive.current) setBusy(false);
  };

  const { open } = useModals();
  const openRow = async (n: NotificationItem) => {
    const name = names[`${n.table}:${n.rowId}`];
    if (!n.readAt) void mark([n.id]);
    if (name == null) {
      toast.info(NOTIFY_COPY.gone);
      return;
    }
    const sel = useSelection.getState();
    if (sel.workspaceId !== n.workspace.id) sel.setWorkspaceId(n.workspace.id);
    if (n.table === 'request') useSelection.getState().selectRequest(n.rowId);
    // F6b-00: an offline public page opens the folder's docs (with its plan notice).
    // The folder's Overview holds the Public page section.
    if (n.kind === 'docs_offline') useSelection.getState().openFolderTab(n.rowId, { section: 'overview' });
    else open({ kind: 'comments', workspaceId: n.workspace.id, table: n.table, rowId: n.rowId, name });
  };

  const unread = unreadIn(pager);
  const hasRows = pager.items.length > 0 || (pager.invites?.length ?? 0) > 0;

  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={NOTIFY_COPY.title}
      className="max-w-md max-sm:max-w-full"
    >
      <div className="flex flex-col gap-3">
        {offline && (
          <p role="status" className="flex items-center gap-1.5 rounded-md border border-border bg-bg px-3 py-2 text-xs text-text-muted">
            <WifiOff size={12} className="shrink-0" />
            {NOTIFY_COPY.offline}
          </p>
        )}

        <div className="flex items-center justify-between gap-3">
          <EmailSwitch offline={offline} />
          <Button
            size="sm"
            variant="ghost"
            disabled={unread === 0 || offline || busy}
            title={offline ? NOTIFY_COPY.offlineMark : undefined}
            onClick={() => void markAll()}
          >
            {busy && <Loader2 size={11} className="animate-spin" />}
            Mark all as read
          </Button>
        </div>

        {status.kind === 'loading' ? (
          <p className="px-3 py-6 text-center text-xs text-text-muted">{NOTIFY_COPY.loading}</p>
        ) : status.kind === 'error' && !pager.loaded ? (
          <div role="alert" className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-xs text-error">
            <p>{status.code === 'OFFLINE' ? NOTIFY_COPY.offline : NOTIFY_COPY.loadError}</p>
            <Button size="sm" variant="outline" className="mt-1.5" onClick={() => void loadFirst()}>
              Try again
            </Button>
          </div>
        ) : !hasRows ? (
          <p className="px-3 py-6 text-center text-xs text-text-muted">{NOTIFY_COPY.empty}</p>
        ) : (
          <div className="max-h-[55vh] overflow-y-auto pr-1">
            <ul role="list" className="flex flex-col gap-1">
              {(pager.invites ?? []).map((inv) => (
                <li key={inv.id}>
                  <button
                    type="button"
                    onClick={() => open({ kind: 'teams' })}
                    className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <UserPlus size={14} className="mt-0.5 shrink-0 text-text-muted" />
                    <span className="min-w-0 flex-1 text-xs text-text">{inviteText(inv.inviterName, inv.teamName)}</span>
                  </button>
                </li>
              ))}
              {pager.items.map((n) => {
                const name = names[`${n.table}:${n.rowId}`];
                const gone = name === null;
                return (
                  <li key={n.id} className="flex items-start gap-1">
                    <button
                      type="button"
                      onClick={() => void openRow(n)}
                      className={cn(
                        'flex min-w-0 flex-1 items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-bg',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                        gone && 'text-text-muted',
                      )}
                    >
                      {n.kind === 'docs_offline' ? (
                        <Globe size={14} className="mt-0.5 shrink-0 text-text-muted" />
                      ) : n.kind === 'mention' ? (
                        <AtSign size={14} className="mt-0.5 shrink-0 text-text-muted" />
                      ) : (
                        <MessageSquare size={14} className="mt-0.5 shrink-0 text-text-muted" />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className={cn('line-clamp-2 break-words text-xs', gone ? 'text-text-muted' : 'text-text')}>
                          {notificationText(n, name ?? '…')}
                        </span>
                        {n.excerpt && n.kind !== 'docs_offline' && <span className="mt-0.5 block truncate text-[11px] text-text-muted">{n.excerpt}</span>}
                        <span className="mt-0.5 flex items-center gap-2 text-[11px] text-text-muted">
                          <span title={absoluteShort(n.createdAt)}>{relativeShort(n.createdAt)}</span>
                          {!n.readAt && <span className="font-medium text-text">New</span>}
                        </span>
                      </span>
                    </button>
                    {!n.readAt && (
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Mark as read"
                        title={offline ? NOTIFY_COPY.offlineMark : 'Mark as read'}
                        disabled={offline}
                        onClick={() => void mark([n.id])}
                      >
                        <Check size={12} />
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
            {canLoadMoreNotifications(pager) && (
              <div className="mt-2 flex flex-col items-center gap-1">
                <Button size="sm" variant="outline" onClick={() => void loadMore()} disabled={status.kind === 'more'}>
                  {status.kind === 'more' && <Loader2 size={11} className="animate-spin" />}
                  Load more
                </Button>
                {moreError && <p className="text-[11px] text-error">{NOTIFY_COPY.loadError}</p>}
              </div>
            )}
            {notificationsHidden(pager) && (
              <p className="mt-2 text-center text-[11px] text-text-muted">{NOTIFY_COPY.hiddenOlder}</p>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}

/**
 * "Email me" switch for mentions and replies. Hidden when the server sends no
 * mail or does not have the switch. Saved at once; put back if saving fails.
 */
function EmailSwitch({ offline }: { offline: boolean }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let alive = true;
    void voltApi
      .authExt({ op: 'accountInfo' })
      .then((r) => {
        if (alive && r.mailConfigured === true && typeof r.emailNotifications === 'boolean') setOn(r.emailNotifications);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  if (on === null) return <span />;
  return (
    <label className="flex min-w-0 items-center gap-1.5 text-xs text-text-muted">
      <input
        type="checkbox"
        className="accent-accent"
        checked={on}
        disabled={offline || saving}
        onChange={(e) => {
          const next = e.target.checked;
          setOn(next);
          setSaving(true);
          void voltApi
            .authExt({ op: 'setEmailNotifications', on: next })
            .then((r) => {
              if (r.ok !== true) {
                setOn(!next);
                toast.error("Couldn't save the email setting. Try again.");
              }
            })
            .catch(() => setOn(!next))
            .finally(() => setSaving(false));
        }}
      />
      <span className="truncate">Email me about mentions and replies</span>
    </label>
  );
}
