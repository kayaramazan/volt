// F6-01: share links to a request or folder (docs/decisions/F6.md). A link
// carries only ids; it grants nothing (the recipient must already be a member)
// and never runs or edits anything. Pure helpers, no state.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ItemKind = 'r' | 'f';

export interface ItemRef {
  workspaceId: string;
  type: ItemKind;
  id: string;
}

/** `volt://item/<ws>/<r|f>/<id>` or null when an id is not a UUID. */
export function voltItemUrl(ref: ItemRef): string | null {
  if (!UUID_RE.test(ref.workspaceId) || !UUID_RE.test(ref.id) || (ref.type !== 'r' && ref.type !== 'f')) return null;
  return `volt://item/${ref.workspaceId.toLowerCase()}/${ref.type}/${ref.id.toLowerCase()}`;
}

/** HTTPS form served by the backend's /l page (the ids stay in the fragment). */
export function webItemUrl(base: string, ref: ItemRef): string | null {
  const app = voltItemUrl(ref);
  if (!app || !/^https?:\/\//i.test(base)) return null;
  return `${base.replace(/\/+$/, '')}/l#${app.slice('volt://'.length)}`;
}

export const LINK_COPY = {
  copied: 'Link copied.',
  copyFailed: "Couldn't copy the link. Try again.",
  notSynced: 'Sync this workspace to share links.',
  menu: 'Copy link',
  notAvailable: 'Not available: no access or not synced yet.',
} as const;

/**
 * Is a link offered for this row: signed in, a synced (cloud) workspace, and
 * the row has reached the server at least once. Local-only/unsynced rows get
 * the disabled item with LINK_COPY.notSynced.
 */
export function linkState(opts: {
  signedIn: boolean;
  localOnly: boolean | undefined;
  remoteRevision: string | number | null | undefined;
}): 'hidden' | 'disabled' | 'ready' {
  if (!opts.signedIn) return 'hidden';
  if (opts.localOnly) return 'disabled';
  const rev = String(opts.remoteRevision ?? '0');
  return rev === '0' || rev === '' ? 'disabled' : 'ready';
}

/**
 * Where an item link goes, given what exists locally. `live` rows only (not
 * deleted); a row of another workspace than the link says = not available.
 */
export function resolveItemLink(
  ref: ItemRef,
  lookup: { workspaceKnown: boolean; request: { id: string; workspaceId: string; deletedAt?: number | null } | null; folder: { id: string; workspaceId: string; deletedAt?: number | null } | null },
): 'open-request' | 'open-folder' | 'not-available' {
  if (!lookup.workspaceKnown) return 'not-available';
  if (ref.type === 'r') {
    const r = lookup.request;
    return r && r.id === ref.id && r.workspaceId === ref.workspaceId && !r.deletedAt ? 'open-request' : 'not-available';
  }
  const f = lookup.folder;
  return f && f.id === ref.id && f.workspaceId === ref.workspaceId && !f.deletedAt ? 'open-folder' : 'not-available';
}

export const SYNCING_TEXT = 'Syncing…';

export type LinkEvent = { type?: string; table?: string; workspaceId?: string; state?: string };

/** Is this event one that can settle a waiting link (a pull of its workspace, the list, or the sync going offline/error)? */
export function isWaitEvent(ev: LinkEvent, waiting: ItemRef): boolean {
  if (ev.type === 'data:changed') return ev.table === 'workspace' || (ev.workspaceId === waiting.workspaceId && (ev.table === 'request' || ev.table === 'collection'));
  return ev.type === 'sync:stateChanged' && (ev.state === 'offline' || ev.state === 'error');
}

/**
 * What to do with a link that was waiting for its workspace to sync, once an
 * event arrived and the item was looked up again. No timers: the wait ends on
 * the first pull of that workspace (or the sync failing), then "not available".
 * A workspace-list refresh alone only retries.
 */
export function waitStep(ev: LinkEvent, found: boolean): 'open' | 'keep' | 'fail' {
  if (found) return 'open';
  if (ev.type === 'data:changed' && ev.table === 'workspace') return 'keep';
  return 'fail';
}
