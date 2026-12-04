// F6-04 "Public page" section of the collection docs modal (docs/decisions/
// F6-ui.md section 4 + F6.md user decisions: OWNER only in team workspaces,
// Pro and up, bodies opt-in, snapshot refreshed with "Update page"). Copy and
// pure helpers only.

import type { ShareErrorCode } from '@/lib/share-types';

export const DOCS_COPY = {
  heading: 'Public page',
  intro: "Publish a read-only page of this collection's documentation.",
  shown: 'Shown: request names, methods, URLs, descriptions, parameter and header names.',
  never: 'Never shown: auth settings, secret values, environment values, scripts, history, comments.',
  bodies: 'Include request bodies and saved examples',
  bodiesHint: 'Off by default. Values of secret-looking headers and parameters are always hidden.',
  preview: 'Preview and publish',
  previewing: 'Checking…',
  publish: 'Publish',
  publishAnyway: 'Publish anyway',
  publishing: 'Publishing…',
  confirm: 'Anyone with the link can read this page. Publish?',
  cancel: 'Cancel',
  update: 'Update page',
  updating: 'Updating…',
  unpublish: 'Unpublish',
  unpublishConfirm: 'Unpublish this page? The link will stop working.',
  copyLink: 'Copy link',
  copied: 'Link copied.',
  open: 'Open',
  snapshot: 'Changes appear after you click Update page.',
  upsell: 'Public docs pages are available on the Pro plan.',
  adminNote: 'Ask your company admin to upgrade.',
  offline: "You're offline. Reconnect to publish.",
  offlinePlan: 'This page is offline because of your plan',
  planReadOnly: 'This workspace is read-only because of your plan.',
  loadError: "Couldn't load the page status.",
  secretTitle: 'This page contains a secret value.',
  secretBody: (keys: readonly string[]) =>
    `The text to be published contains the value of ${keys.length === 1 ? 'a secret variable' : 'secret variables'}: ${keys.map((k) => `{{${k}}}`).join(', ')}. Anyone with the link would see it.`,
  last: (when: string) => `Last published ${when}`,
  summary: (p: { folders: number; requests: number; redactions: number; htmlBytes: number }) =>
    `${p.requests} request${p.requests === 1 ? '' : 's'} in ${p.folders} folder${p.folders === 1 ? '' : 's'}` +
    (p.redactions > 0 ? `, ${p.redactions} value${p.redactions === 1 ? '' : 's'} hidden` : '') +
    ` (${formatBytes(p.htmlBytes)})`,
} as const;

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function publishErrorText(code: ShareErrorCode): string {
  switch (code) {
    case 'OFFLINE':
      return DOCS_COPY.offline;
    case 'PLAN_LIMIT':
      return 'Your plan has no room for another public page.';
    case 'PLAN_READ_ONLY':
      return DOCS_COPY.planReadOnly;
    case 'FORBIDDEN':
      return 'Only the workspace owner can publish docs.';
    case 'TOO_LARGE':
      return 'This collection is too large for one public page. Publish a subfolder.';
    case 'RATE_LIMITED':
      return "You're publishing too fast. Try again in a minute.";
    case 'UNSUPPORTED':
      return 'This server does not support public pages yet.';
    default:
      return "Couldn't publish. Try again.";
  }
}

/**
 * Who sees the section: signed in, a backend that sends `share`, and either a
 * personal workspace or the OWNER of the team workspace.
 */
export function showPublicSection(opts: {
  signedIn: boolean;
  hasShareFlags: boolean;
  isTeamWorkspace: boolean;
  role: string | null | undefined;
  /** Never synced: the server has no such workspace. */
  localOnly?: boolean;
}): boolean {
  if (!opts.signedIn || !opts.hasShareFlags || opts.localOnly) return false;
  return !opts.isTeamWorkspace || opts.role === 'OWNER';
}
