// F6 sharing: shapes shared by main (electron/core/share) and the renderer
// (public page section, folder Access tab, share-link copy). Types and a few
// constants only: no React, no runtime state.

import type { DocsPreview, PublishedDocView } from '@volt/shared';

export type ShareErrorCode =
  | 'SIGNED_OUT'
  | 'OFFLINE'
  | 'UNSUPPORTED' // old server: no such route
  | 'FORBIDDEN' // not the workspace owner / not a member
  | 'NOT_FOUND'
  | 'PLAN_LIMIT' // plan lacks the feature or its cap is reached (402)
  | 'PLAN_READ_ONLY'
  | 'TOO_LARGE' // DOCS_TOO_LARGE (422)
  | 'RATE_LIMITED'
  | 'HAS_SECRET'
  | 'ERROR';

export type ShareResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: Exclude<ShareErrorCode, 'HAS_SECRET'>; status?: number }
  /** Names of this user's secret variables whose values are in the text to publish. */
  | { ok: false; code: 'HAS_SECRET'; keys: string[] };

/** Preview as the renderer sees it: counts only, the plain text stays in main. */
export type DocsPreviewView = Omit<DocsPreview, 'text'> & { secretKeys: string[] };

export type PublishedDoc = PublishedDocView & { url: string };

export type ShareCall =
  | { op: 'state' }
  | { op: 'linkBase' }
  | { op: 'docs:list'; workspaceId: string }
  | { op: 'docs:preview'; workspaceId: string; collectionId: string; bodies: boolean }
  | {
      op: 'docs:publish';
      workspaceId: string;
      collectionId: string;
      bodies: boolean;
      /** The user confirmed "Publish anyway" after the secret scan. */
      allowSecret?: boolean;
      /** Open the page in the browser once published (first publish). */
      openAfter?: boolean;
    }
  | { op: 'docs:unpublish'; workspaceId: string; collectionId: string }
  | { op: 'folder:access'; workspaceId: string; collectionId: string; editors: string[] | null };

export interface ShareFlagsView {
  publish: boolean;
  folderAcl: boolean;
  forks: boolean;
}
export type ShareEvent = { type: 'share:flags'; flags: Record<string, ShareFlagsView> };
