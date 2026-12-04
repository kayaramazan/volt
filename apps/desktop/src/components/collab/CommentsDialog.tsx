// F5-01 comments dialog (docs/decisions/F5-ui.md section 1, F5.md "F5-01").
// Lazy chunk: App imports it with React.lazy only while the dialog is open.
//
// Resource rules: nothing is fetched or mounted until the dialog opens; the
// first page (30) is one request; "Load earlier comments" adds a page by
// click (no infinite scroll, no auto-fetch) up to 4 pages (120 comments) in
// component state, then stops with a muted line. The only listener is the
// `collab:comments` event while this dialog is open (main forwards it for this
// row only, and only while the window is visible); it adds a "N new comments"
// button instead of inserting under the cursor. Unmount aborts requests in
// main, tells main the dialog closed and drops everything. No timer, no polling.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Lock, User, WifiOff } from 'lucide-react';

import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { EntryView } from '@/components/plan/PlanUi';
import { useMe } from '@/components/history/LastEdited';
import { useIsOffline, useMembers, useWorkspaceRole } from '@/hooks/useCollab';
import { useReadOnlyCause } from '@/hooks/useReadOnly';
import { useSyncStatus, useWorkspaces } from '@/hooks/useData';
import {
  COMMENT_COPY,
  EMPTY_COMMENTS,
  absoluteShort,
  activeMention,
  addOlderComments,
  bodyToComposer,
  canDeleteComment,
  canLoadOlderComments,
  commentsHidden,
  composerToBody,
  counterText,
  excludeSelf,
  filterMembers,
  isNewFromOthers,
  firstCommentPage,
  insertMention,
  isLongBody,
  listErrorRetryable,
  listErrorText,
  mentionLabel,
  relativeShort,
  removeComment,
  sendErrorText,
  splitMentions,
  upsertComment,
  type CommentPager,
} from '@/lib/collab';
import {
  COMMENT_MAX_CHARS,
  type CollabErrorCode,
  type CollabResult,
  type CollabTable,
  type CollabUser,
  type CommentItem,
  type CommentPage,
  type MemberItem,
} from '@/lib/collab-types';
import { findWorkspace, planStatusOf, scopeEntry, workspaceScope, type PlanEntry } from '@/lib/plan';
import { cn } from '@/lib/util';
import { onVoltEvent } from '@/lib/volt-api';
import { selectCollabGated, useCollab } from '@/stores/collab';
import { useModals } from '@/stores/modals';
import { toast } from '@/stores/toasts';

interface Target {
  workspaceId: string;
  table: CollabTable;
  rowId: string;
  name: string;
}

export default function CommentsDialog() {
  const { current, close } = useModals();
  if (current.kind !== 'comments') return null;
  const target: Target = {
    workspaceId: current.workspaceId,
    table: current.table,
    rowId: current.rowId,
    name: current.name,
  };
  return <CommentsPanel key={`${target.table}:${target.rowId}`} target={target} onClose={close} />;
}

let keyCounter = 0;
const nextKey = (prefix: string) => `${prefix}-${keyCounter++ % 100000}`;

/** Requests of this dialog: keyed so unmount aborts them in main; results after unmount are ignored. */
function usePanelRequests() {
  const keys = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const live = keys.current;
    return () => {
      alive.current = false;
      for (const key of live) void window.volt.collab({ op: 'abort', key }).catch(() => undefined);
      live.clear();
    };
  }, []);
  const run = useCallback(async <T,>(prefix: string, call: (key: string) => Promise<unknown>): Promise<CollabResult<T> | null> => {
    const key = nextKey(prefix);
    keys.current.add(key);
    try {
      const res = (await call(key)) as CollabResult<T>;
      return alive.current ? res : null;
    } catch {
      return alive.current ? { ok: false, code: 'ERROR' } : null;
    } finally {
      keys.current.delete(key);
    }
  }, []);
  return { run };
}

type ListStatus = { kind: 'loading' } | { kind: 'idle' } | { kind: 'more' } | { kind: 'error'; code: CollabErrorCode };

function CommentsPanel({ target, onClose }: { target: Target; onClose: () => void }) {
  const { run } = usePanelRequests();
  const [pager, setPager] = useState<CommentPager>(EMPTY_COMMENTS);
  const [status, setStatus] = useState<ListStatus>({ kind: 'loading' });
  const [moreError, setMoreError] = useState(false);
  const [newCount, setNewCount] = useState(0);
  const lastOwnAt = useRef<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const stickBottom = useRef(true);
  const keepTop = useRef<number | null>(null);

  const { meId } = useMe();
  const role = useWorkspaceRole(target.workspaceId);
  const offline = useIsOffline();
  const cause = useReadOnlyCause(target.workspaceId);
  const { data: workspaces } = useWorkspaces();
  const { data: sync } = useSyncStatus();
  const ws = findWorkspace(workspaces as never, target.workspaceId);
  // The flag said "no collaboration" for this team workspace: show the upsell, no composer.
  const gated = useCollab(selectCollabGated(target.workspaceId));
  const upsell = useUpsellEntry(ws, sync);

  const fetchPage = useCallback(
    (before: string | null) =>
      run<CommentPage>('comments', (key) =>
        window.volt.collab({ op: 'comments:list', key, workspaceId: target.workspaceId, table: target.table, rowId: target.rowId, before }),
      ),
    [run, target.workspaceId, target.table, target.rowId],
  );

  const loadFirst = useCallback(async () => {
    setStatus({ kind: 'loading' });
    const res = await fetchPage(null);
    if (!res) return;
    if (!res.ok) {
      setStatus({ kind: 'error', code: res.code });
      return;
    }
    stickBottom.current = true;
    setPager(firstCommentPage(res.data));
    setStatus({ kind: 'idle' });
  }, [fetchPage]);

  // Open: tell main this row's dialog is open (its `comments` events are
  // forwarded now), load the newest page, and listen for those events.
  useEffect(() => {
    void window.volt.collab({ op: 'panel', target: { workspaceId: target.workspaceId, table: target.table, rowId: target.rowId } }).catch(() => undefined);
    void loadFirst();
    const off = onVoltEvent((event) => {
      const e = event as unknown as { type?: string; workspaceId?: string; table?: string; rowId?: string };
      if (e.type === 'collab:comments' && e.workspaceId === target.workspaceId && e.table === target.table && e.rowId === target.rowId) {
        if (isNewFromOthers(Date.now(), lastOwnAt.current)) setNewCount((n) => Math.min(n + 1, 99));
      }
    });
    return () => {
      off();
      void window.volt.collab({ op: 'panel', target: null }).catch(() => undefined);
    };
  }, [loadFirst, target.workspaceId, target.table, target.rowId]);

  // Scroll: newest at the bottom on load / own post; keep the view when older comments are added on top.
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (keepTop.current !== null) {
      el.scrollTop = el.scrollHeight - keepTop.current;
      keepTop.current = null;
    } else if (stickBottom.current) {
      el.scrollTop = el.scrollHeight;
      stickBottom.current = false;
    }
  }, [pager.items]);

  const loadOlder = async () => {
    if (!canLoadOlderComments(pager) || status.kind === 'more') return;
    setStatus({ kind: 'more' });
    setMoreError(false);
    const res = await fetchPage(pager.nextBefore);
    if (!res) return;
    if (!res.ok) setMoreError(true);
    else {
      keepTop.current = listRef.current?.scrollHeight ?? null;
      setPager((p) => addOlderComments(p, res.data));
    }
    setStatus({ kind: 'idle' });
  };

  const showNew = async () => {
    setNewCount(0);
    await loadFirst();
  };

  const post = useCallback(
    async (body: string, allowSecret: boolean): Promise<CollabResult<CommentItem>> => {
      const res = await run<CommentItem>('post', () =>
        window.volt.collab({ op: 'comments:create', workspaceId: target.workspaceId, table: target.table, rowId: target.rowId, body, allowSecret }),
      );
      if (!res) return { ok: false, code: 'ABORTED' };
      if (res.ok) {
        lastOwnAt.current = Date.now();
        stickBottom.current = true;
        setPager((p) => upsertComment({ ...p, loaded: true }, res.data));
      }
      return res;
    },
    [run, target.workspaceId, target.table, target.rowId],
  );

  const edit = useCallback(
    async (id: string, body: string, allowSecret: boolean): Promise<CollabResult<CommentItem>> => {
      const res = await run<CommentItem>('edit', () =>
        window.volt.collab({ op: 'comments:update', workspaceId: target.workspaceId, commentId: id, body, allowSecret }),
      );
      if (!res) return { ok: false, code: 'ABORTED' };
      if (res.ok) {
        lastOwnAt.current = Date.now();
        setPager((p) => upsertComment(p, res.data));
      }
      return res;
    },
    [run, target.workspaceId],
  );

  const remove = useCallback(
    async (id: string) => {
      const res = await run<unknown>('delete', () => window.volt.collab({ op: 'comments:delete', commentId: id }));
      if (!res) return;
      if (res.ok || res.code === 'NOT_FOUND') {
        lastOwnAt.current = Date.now();
        setPager((p) => removeComment(p, id));
      } else toast.error(sendErrorText(res.code));
    },
    [run],
  );

  const writeBlocked = gated ? 'gated' : cause === 'plan' ? 'plan' : null;
  const composerDisabled = offline || writeBlocked !== null;
  const hasAny = pager.items.length > 0;

  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={COMMENT_COPY.title}
      description={target.name}
      className="max-w-xl max-sm:max-w-full"
    >
      <div className="flex flex-col gap-3">
        {offline && (
          <p role="status" className="flex items-center gap-1.5 rounded-md border border-border bg-bg px-3 py-2 text-xs text-text-muted">
            <WifiOff size={12} className="shrink-0" />
            {COMMENT_COPY.offline}
          </p>
        )}

        {status.kind === 'loading' ? (
          <p className="px-3 py-6 text-center text-xs text-text-muted">{COMMENT_COPY.loading}</p>
        ) : status.kind === 'error' && !pager.loaded ? (
          gated && status.code !== 'OFFLINE' ? null : (
            <ListError code={status.code} onRetry={listErrorRetryable(status.code) ? () => void loadFirst() : null} />
          )
        ) : (
          <div ref={listRef} className="max-h-[45vh] min-h-[6rem] overflow-y-auto pr-1">
            {canLoadOlderComments(pager) && (
              <div className="mb-2 flex flex-col items-center gap-1">
                <Button size="sm" variant="outline" onClick={() => void loadOlder()} disabled={status.kind === 'more'}>
                  {status.kind === 'more' && <Loader2 size={11} className="animate-spin" />}
                  Load earlier comments
                </Button>
                {moreError && <p className="text-[11px] text-error">{COMMENT_COPY.loadError}</p>}
              </div>
            )}
            {commentsHidden(pager) && <p className="mb-2 text-center text-[11px] text-text-muted">{COMMENT_COPY.hiddenOlder}</p>}
            {!hasAny ? (
              <p className="px-3 py-6 text-center text-xs text-text-muted">
                {writeBlocked === null ? COMMENT_COPY.emptyEditor : COMMENT_COPY.emptyReadOnly}
              </p>
            ) : (
              <ul role="list" className="flex flex-col gap-3">
                {pager.items.map((c) => (
                  <li key={c.id}>
                    <CommentRow
                      comment={c}
                      workspaceId={target.workspaceId}
                      canEdit={!!meId && c.author?.id === meId && !composerDisabled}
                      canDelete={canDeleteComment({ authorId: c.author?.id, meId, role, offline })}
                      onEdit={edit}
                      onDelete={remove}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* One polite announcement per batch: the status region holds the visible text, once. */}
        <div role="status" aria-live="polite" className="self-center">
          {newCount > 0 && (
            <button
              type="button"
              onClick={() => void showNew()}
              className="rounded-md border border-border bg-bg px-3 py-1 text-xs text-text-muted hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {newCount} new comment{newCount === 1 ? '' : 's'}
            </button>
          )}
        </div>

        {writeBlocked === 'gated' ? (
          <div className="rounded-md border border-border bg-bg px-3 py-2 text-xs text-text-muted">
            <p className="flex items-center gap-1.5 text-text">
              <Lock size={12} className="shrink-0" />
              {COMMENT_COPY.upsell}
            </p>
            {upsell && (
              <div className="mt-1.5">
                <EntryView entry={upsell} />
              </div>
            )}
          </div>
        ) : writeBlocked === 'plan' ? (
          <p className="rounded-md border border-border bg-bg px-3 py-2 text-xs text-text-muted">{COMMENT_COPY.planReadOnly}</p>
        ) : (
          <Composer
            workspaceId={target.workspaceId}
            disabled={composerDisabled}
            placeholder={offline ? COMMENT_COPY.offline : COMMENT_COPY.placeholder}
            submitLabel="Comment"
            onSubmit={post}
            dialogAutofocus
          />
        )}
      </div>
    </Dialog>
  );
}


/** Upgrade entry for a plan without comments: the button for owners and individuals, a note for company members. */
function useUpsellEntry(ws: ReturnType<typeof findWorkspace>, sync: unknown): PlanEntry | null {
  const account = planStatusOf(sync)?.account;
  if (!account || !ws) return null;
  const scope = workspaceScope(account, ws);
  if (!scope) return null;
  return scopeEntry(account, scope) ?? { kind: 'note', text: COMMENT_COPY.adminNote };
}

function ListError({ code, onRetry }: { code: CollabErrorCode; onRetry: (() => void) | null }) {
  return (
    <div role="alert" className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-xs text-error">
      <p>{listErrorText(code)}</p>
      {onRetry && (
        <Button size="sm" variant="outline" className="mt-1.5" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

function Avatar({ author }: { author: CollabUser | null }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent/20 text-[11px] font-semibold text-text"
    >
      {author ? ([...author.name.trim()][0]?.toUpperCase() ?? <User size={12} />) : <User size={12} />}
    </span>
  );
}

function CommentRow({
  comment,
  workspaceId,
  canEdit,
  canDelete,
  onEdit,
  onDelete,
}: {
  comment: CommentItem;
  workspaceId: string;
  canEdit: boolean;
  canDelete: boolean;
  onEdit: (id: string, body: string, allowSecret: boolean) => Promise<CollabResult<CommentItem>>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const name = comment.author?.name ?? COMMENT_COPY.deletedUser;
  const long = isLongBody(comment.body);
  const initial = useMemo(() => bodyToComposer(comment.body, comment.mentions), [comment.body, comment.mentions]);

  return (
    <div className="flex gap-2">
      <Avatar author={comment.author} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2 text-xs">
          <span className="min-w-0 truncate font-medium text-text">{name}</span>
          <span className="shrink-0 text-[11px] text-text-muted" title={absoluteShort(comment.createdAt)}>
            {relativeShort(comment.createdAt)}
          </span>
          {comment.editedAt && (
            <span className="shrink-0 text-[11px] text-text-muted" title={absoluteShort(comment.editedAt)}>
              edited
            </span>
          )}
        </div>

        {editing ? (
          <div className="mt-1">
            <Composer
              workspaceId={workspaceId}
              disabled={false}
              placeholder={COMMENT_COPY.placeholder}
              submitLabel="Save"
              initialText={initial.text}
              initialPicks={initial.picks}
              onSubmit={(body, allow) => onEdit(comment.id, body, allow)}
              onDone={() => setEditing(false)}
              onCancel={() => setEditing(false)}
              focusOnMount
            />
          </div>
        ) : (
          <>
            <p
              className={cn(
                'mt-0.5 whitespace-pre-wrap break-words text-13 text-text',
                long && !expanded && 'max-h-[18rem] overflow-hidden',
              )}
            >
              {splitMentions(comment.body).map((seg, i) =>
                seg.kind === 'text' ? (
                  <span key={i}>{seg.text}</span>
                ) : (
                  <span key={i} className="font-medium">
                    {mentionLabel(seg.id, comment.mentions)}
                  </span>
                ),
              )}
            </p>
            {long && (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="mt-0.5 text-[11px] text-accent hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
              >
                {expanded ? 'Show less' : 'Show more'}
              </button>
            )}
            {confirming ? (
              <div className="mt-1 flex items-center gap-2 text-xs">
                <span className="text-text">Delete this comment?</span>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={deleting}
                  onClick={async () => {
                    setDeleting(true);
                    await onDelete(comment.id);
                    setDeleting(false);
                    setConfirming(false);
                  }}
                >
                  Delete
                </Button>
                <Button size="sm" variant="ghost" data-autofocus onClick={() => setConfirming(false)}>
                  Cancel
                </Button>
              </div>
            ) : (
              (canEdit || canDelete) && (
                <div className="mt-0.5 flex flex-wrap items-center gap-1">
                  {canEdit && (
                    <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[11px]" onClick={() => setEditing(true)}>
                      Edit
                    </Button>
                  )}
                  {canDelete && (
                    <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[11px]" onClick={() => setConfirming(true)}>
                      Delete
                    </Button>
                  )}
                </div>
              )
            )}
          </>
        )}
      </div>
    </div>
  );
}

interface ComposerProps {
  workspaceId: string;
  disabled: boolean;
  placeholder: string;
  submitLabel: string;
  initialText?: string;
  initialPicks?: CollabUser[];
  /** First field of the dialog: focused by the Dialog itself (data-autofocus), not by React. */
  dialogAutofocus?: boolean;
  /** Opened later inside the dialog (inline edit): focus on mount. */
  focusOnMount?: boolean;
  onSubmit: (body: string, allowSecret: boolean) => Promise<CollabResult<CommentItem>>;
  onDone?: () => void;
  onCancel?: () => void;
}

/**
 * Multi-line composer with the @mention listbox. Members load on the first
 * "@" (one request, cached 5 minutes) and are filtered locally: no request per
 * keystroke. Focus stays in the textarea (aria-activedescendant). Ctrl/Cmd+Enter
 * sends; Escape inside the list closes only the list. A body holding one of the
 * user's secret values is stopped by main; this offers "Replace with {{key}}"
 * (fills the composer with the redacted text) or "Send anyway".
 */
function Composer({
  workspaceId,
  disabled,
  placeholder,
  submitLabel,
  initialText = '',
  initialPicks = [],
  dialogAutofocus,
  focusOnMount,
  onSubmit,
  onDone,
  onCancel,
}: ComposerProps) {
  const [text, setText] = useState(initialText);
  const [picks, setPicks] = useState<CollabUser[]>(initialPicks);
  const [caret, setCaret] = useState(initialText.length);
  const [listClosed, setListClosed] = useState(false);
  const [index, setIndex] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<{ keys: string[]; redacted: string } | null>(null);
  const [wantMembers, setWantMembers] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const alive = useRef(true);
  const listId = useMemo(() => `mention-${nextKey('l')}`, []);

  useEffect(() => {
    alive.current = true;
    if (focusOnMount) area.current?.focus();
    return () => {
      alive.current = false;
    };
  }, [focusOnMount]);

  const mention = listClosed || disabled ? null : activeMention(text, caret);
  useEffect(() => {
    if (mention) setWantMembers(true);
  }, [mention]);
  const { data: allMembers, isError: membersFailed } = useMembers(workspaceId, wantMembers);
  const { meId } = useMe();
  const members = allMembers ? excludeSelf(allMembers, meId) : allMembers;
  const options: MemberItem[] = mention && members ? filterMembers(members, mention.query) : [];
  const listOpen = !!mention;

  useEffect(() => {
    if (pendingCaret.current !== null && area.current) {
      area.current.setSelectionRange(pendingCaret.current, pendingCaret.current);
      pendingCaret.current = null;
    }
  });

  const pick = (m: MemberItem) => {
    if (!mention) return;
    const next = insertMention(text, mention.start, caret, m.name);
    setText(next.text);
    setCaret(next.caret);
    pendingCaret.current = next.caret;
    setPicks((p) => (p.some((x) => x.id === m.id) ? p : [...p, { id: m.id, name: m.name }]));
    setIndex(0);
    area.current?.focus();
  };

  const submit = async (allowSecret = false) => {
    const trimmed = text.trim();
    if (sending || disabled || !trimmed || text.length > COMMENT_MAX_CHARS) return;
    setSending(true);
    setError(null);
    const res = await onSubmit(composerToBody(trimmed, picks), allowSecret);
    if (!alive.current) return;
    setSending(false);
    if (res.ok) {
      setText('');
      setPicks([]);
      setSecret(null);
      onDone?.();
    } else if (res.code === 'COMMENT_HAS_SECRET') {
      setSecret({ keys: res.keys, redacted: res.redacted });
    } else if (res.code !== 'ABORTED') {
      setError(sendErrorText(res.code));
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (listOpen && options.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setIndex((i) => (i + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pick(options[Math.min(index, options.length - 1)]!);
        return;
      }
    }
    if (listOpen && e.key === 'Escape') {
      e.preventDefault();
      setListClosed(true);
      return;
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void submit();
    }
  };

  const counter = counterText(text.length);
  const over = text.length > COMMENT_MAX_CHARS;
  const activeId = listOpen && options.length > 0 ? `${listId}-${Math.min(index, options.length - 1)}` : undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="relative">
        {listOpen && (
          // The volt-select-content class + data-state make the Dialog treat Escape as ours (it skips its own close).
          <ul
            role="listbox"
            id={listId}
            aria-label="Members to mention"
            data-state="open"
            className="volt-select-content absolute bottom-full left-0 z-10 mb-1 max-h-48 w-full overflow-y-auto rounded-md border border-border bg-bg-elevated p-1 shadow-xl"
          >
            {membersFailed ? (
              <li role="presentation" className="px-2 py-1.5 text-xs text-text-muted">
                {COMMENT_COPY.noMembers}
              </li>
            ) : !members ? (
              <li role="presentation" className="px-2 py-1.5 text-xs text-text-muted">
                Loading members…
              </li>
            ) : options.length === 0 ? (
              <li role="presentation" className="px-2 py-1.5 text-xs text-text-muted">
                {COMMENT_COPY.noMatch}
              </li>
            ) : (
              options.map((m, i) => (
                <li
                  key={m.id}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === Math.min(index, options.length - 1)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(m);
                  }}
                  onMouseEnter={() => setIndex(i)}
                  className={cn(
                    'flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs text-text',
                    i === Math.min(index, options.length - 1) && 'bg-bg',
                  )}
                >
                  <Avatar author={m} />
                  <span className="truncate">{m.name}</span>
                </li>
              ))
            )}
          </ul>
        )}
        <textarea
          ref={area}
          value={text}
          disabled={disabled}
          rows={3}
          data-autofocus={dialogAutofocus ? true : undefined}
          placeholder={placeholder}
          aria-label="Write a comment"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={listOpen}
          aria-controls={listOpen ? listId : undefined}
          aria-activedescendant={activeId}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart);
            setListClosed(false);
            setIndex(0);
            setSecret(null);
            setError(null);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
          className={cn(
            'w-full resize-none rounded-md border bg-bg-elevated px-2.5 py-1.5 text-13 text-text placeholder:text-text-muted',
            'focus:outline-none focus:ring-1 focus:ring-accent disabled:cursor-not-allowed disabled:opacity-50',
            over ? 'border-error focus:ring-error' : 'border-border',
          )}
        />
      </div>

      {error && (
        <p role="alert" className="rounded-md border border-error/30 bg-error/10 px-2 py-1 text-xs text-error">
          {error}
        </p>
      )}

      {secret && (
        <div role="alert" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-text">
          <p>
            {COMMENT_COPY.secretTitle} It matches your value for {secret.keys.map((k) => `{{${k}}}`).join(', ')}. Everyone in this
            workspace can read comments.
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                setText(bodyToComposer(secret.redacted, picks).text);
                setSecret(null);
                area.current?.focus();
              }}
            >
              {secret.keys.length === 1 ? `Replace with {{${secret.keys[0]}}}` : 'Replace with variables'}
            </Button>
            <Button size="sm" variant="outline" disabled={sending} onClick={() => void submit(true)}>
              Send anyway
            </Button>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[11px] text-text-muted">
          {counter ? <span className={over ? 'text-error' : undefined}>{counter}</span> : COMMENT_COPY.hint}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {onCancel && (
            <Button size="sm" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button size="sm" variant="primary" disabled={disabled || sending || !text.trim() || over} onClick={() => void submit()}>
            {sending && <Loader2 size={11} className="animate-spin" />}
            {submitLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
