// F6-02 folder "Access" tab (docs/decisions/F6-ui.md section 2 + user
// decisions: allowlist, OWNER only, Business only). A lazy chunk: loaded only
// when the tab is selected. Members come from the one cached members request
// (5 minutes); saving is one request. No timer, no listener.

import { useEffect, useMemo, useState } from 'react';
import { Lock, WifiOff } from 'lucide-react';

import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { EntryView } from '@/components/plan/PlanUi';
import { useIsOffline, useMembers } from '@/hooks/useCollab';
import { useShareUpsell } from '@/hooks/useShare';
import {
  ACCESS_COPY,
  ACCESS_PAGE,
  ACCESS_SEARCH_MIN,
  editorsToSave,
  filterAccessMembers,
  nearestRuleAncestor,
  sameEditors,
  saveErrorText,
  type AccessRule,
} from '@/lib/folder-access';
import { parseEditors } from '@/lib/folder-acl';
import type { ShareResult } from '@/lib/share-types';
import { toast } from '@/stores/toasts';

export interface AccessFolder {
  id: string;
  name: string;
  parentId: string | null;
  editors?: unknown;
}

export default function FolderAccessTab({
  workspaceId,
  folder,
  folders,
  isOwner,
  folderAclOn,
}: {
  workspaceId: string;
  folder: AccessFolder;
  folders: readonly AccessFolder[];
  isOwner: boolean;
  /** The plan includes folder permissions (`share.folderAcl`). */
  folderAclOn: boolean;
}) {
  const offline = useIsOffline();
  const upsell = useShareUpsell(workspaceId, ACCESS_COPY.adminNote);
  const stored = useMemo(() => parseEditors(folder.editors), [folder.editors]);
  const [rule, setRule] = useState<AccessRule>(stored ? 'restrict' : 'inherit');
  const [canEdit, setCanEdit] = useState<Set<string>>(() => new Set(stored ?? []));
  const [query, setQuery] = useState('');
  const [visible, setVisible] = useState(ACCESS_PAGE);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  // Seed when the tab opens on another folder; the live row refetches on every
  // sync and must not discard unsaved picks.
  useEffect(() => {
    setRule(stored ? 'restrict' : 'inherit');
    setCanEdit(new Set(stored ?? []));
    setError(null);
    setConfirmReset(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder.id]);

  const enabled = folderAclOn;
  const { data: members, isError, isLoading, refetch } = useMembers(workspaceId, enabled);
  const parentRule = useMemo(
    () => nearestRuleAncestor(folder.id, folders.map((f) => ({ id: f.id, name: f.name, parentId: f.parentId, editors: parseEditors(f.editors) }))),
    [folder.id, folders],
  );

  if (!folderAclOn) {
    return (
      <div className="flex flex-col gap-2 p-4 text-xs text-text-muted">
        <p className="flex items-center gap-1.5 text-text">
          <Lock size={12} className="shrink-0" aria-hidden />
          {ACCESS_COPY.upsell}
        </p>
        <EntryView entry={upsell} />
      </div>
    );
  }

  const memberIds = (members ?? []).map((m) => m.id);
  const next = editorsToSave(rule, memberIds, canEdit);
  const dirty = !sameEditors(next, stored);
  const canChange = isOwner && !offline;
  const { rows, total } = filterAccessMembers(members ?? [], query, visible);

  async function save(editors: string[] | null) {
    setSaving(true);
    setError(null);
    try {
      const res = (await window.volt.share({ op: 'folder:access', workspaceId, collectionId: folder.id, editors })) as ShareResult<unknown>;
      if (res.ok) {
        toast.success(ACCESS_COPY.saved);
        if (editors === null) {
          setRule('inherit');
          setCanEdit(new Set());
        }
      } else {
        setError(saveErrorText(res.code));
      }
    } catch {
      setError(ACCESS_COPY.saveError);
    } finally {
      setSaving(false);
      setConfirmReset(false);
    }
  }

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto p-3 text-xs">
      {offline && (
        <p role="status" className="flex items-center gap-1.5 rounded-md border border-border bg-bg px-3 py-2 text-text-muted">
          <WifiOff size={12} className="shrink-0" aria-hidden />
          {ACCESS_COPY.offline}
        </p>
      )}
      {!isOwner && <p className="text-text-muted">{ACCESS_COPY.notOwner}</p>}
      <div className="flex items-center gap-2">
        <span className="text-text-muted" id="access-rule-label">
          Who can edit
        </span>
        <Select
          aria-label="Who can edit"
          value={rule}
          disabled={!canChange}
          onChange={(e) => setRule(e.target.value as AccessRule)}
          options={[
            { value: 'inherit', label: ACCESS_COPY.ruleInherit },
            { value: 'restrict', label: ACCESS_COPY.ruleRestrict },
          ]}
          className="w-56"
        />
      </div>
      <p className="text-text-muted">{rule === 'inherit' ? ACCESS_COPY.inherit : ACCESS_COPY.hint}</p>
      {parentRule && <p className="text-text-muted">{ACCESS_COPY.parentRule(parentRule)}</p>}

      {rule === 'restrict' &&
        (isLoading ? (
          <p className="py-4 text-center text-text-muted">{ACCESS_COPY.loading}</p>
        ) : isError ? (
          <div role="alert" className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-error">
            <p>{ACCESS_COPY.loadError}</p>
            <Button size="sm" variant="outline" className="mt-1.5" onClick={() => void refetch()}>
              Try again
            </Button>
          </div>
        ) : (
          <div className="flex min-h-0 flex-col gap-2">
            {(members?.length ?? 0) > ACCESS_SEARCH_MIN && (
              <Input
                placeholder={ACCESS_COPY.search}
                aria-label={ACCESS_COPY.search}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setVisible(ACCESS_PAGE);
                }}
              />
            )}
            {(members?.length ?? 0) === 0 ? (
              <p className="text-text-muted">{ACCESS_COPY.noMembers}</p>
            ) : (
              <ul role="list" className="flex flex-col gap-1">
                {rows.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded px-1 py-0.5">
                    <span className="min-w-0 truncate text-text">{m.name}</span>
                    <Select
                      aria-label={`${m.name}: access`}
                      value={canEdit.has(m.id) ? 'edit' : 'view'}
                      disabled={!canChange}
                      onChange={(e) =>
                        setCanEdit((prev) => {
                          const n = new Set(prev);
                          if (e.target.value === 'edit') n.add(m.id);
                          else n.delete(m.id);
                          return n;
                        })
                      }
                      options={[
                        { value: 'edit', label: ACCESS_COPY.canEdit },
                        { value: 'view', label: ACCESS_COPY.canView },
                      ]}
                      className="w-32"
                    />
                  </li>
                ))}
              </ul>
            )}
            {rows.length < total && (
              <Button size="sm" variant="outline" className="self-start" onClick={() => setVisible((v) => v + ACCESS_PAGE)}>
                {ACCESS_COPY.loadMore}
              </Button>
            )}
          </div>
        ))}

      {error && (
        <p role="alert" className="text-error">
          {error}
        </p>
      )}

      {isOwner && (
        <div className="mt-auto flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
          {stored && !confirmReset && (
            <Button variant="ghost" size="sm" disabled={!canChange || saving} onClick={() => setConfirmReset(true)} className="mr-auto">
              {ACCESS_COPY.reset}
            </Button>
          )}
          {confirmReset && (
            <span className="mr-auto flex items-center gap-2 text-text">
              {ACCESS_COPY.resetConfirm}
              <Button size="sm" variant="danger" disabled={saving} onClick={() => void save(null)}>
                Remove
              </Button>
              <Button size="sm" variant="ghost" data-autofocus onClick={() => setConfirmReset(false)}>
                Cancel
              </Button>
            </span>
          )}
          <Button size="sm" disabled={!dirty || !canChange || saving || (rule === 'restrict' && !members)} onClick={() => void save(next)}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      )}
    </div>
  );
}
