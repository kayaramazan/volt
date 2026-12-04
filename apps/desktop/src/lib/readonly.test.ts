import { describe, expect, it } from 'vitest';

import { blockedWriteText, HINT_TEXT, isReadOnlyError, isWorkspaceReadOnly, PLAN_READ_ONLY_HINT, readOnlyCause, readOnlyMenu, readOnlyNote, VIEWER_TOOLTIP } from './readonly';
import { showReadOnlyHint, useReadOnlyHint } from '@/stores/readonly';

const list = {
  personal: [{ id: 'p1', ownerTeamId: null, role: 'OWNER' }],
  team: [
    { id: 'v1', ownerTeamId: 't', role: 'VIEWER' },
    { id: 'e1', ownerTeamId: 't', role: 'EDITOR' },
  ],
};

describe('isWorkspaceReadOnly', () => {
  it('is read-only only for a team workspace whose role is VIEWER', () => {
    expect(isWorkspaceReadOnly(list, 'v1')).toBe(true);
    expect(isWorkspaceReadOnly(list, 'e1')).toBe(false);
    expect(isWorkspaceReadOnly(list, 'p1')).toBe(false);
    expect(isWorkspaceReadOnly(list, null)).toBe(false);
  });

  it('treats a not-yet-loaded list as read-only (no flicker of editable controls)', () => {
    expect(isWorkspaceReadOnly(undefined, 'v1')).toBe(true);
  });

  it('unlocks when the role changes to EDITOR', () => {
    const promoted = { ...list, team: [{ id: 'v1', ownerTeamId: 't', role: 'EDITOR' }] };
    expect(isWorkspaceReadOnly(promoted, 'v1')).toBe(false);
  });
});

describe('isReadOnlyError', () => {
  it('matches the IPC-wrapped trigger error only', () => {
    expect(isReadOnlyError(new Error("Error invoking remote method 'apiRequest:update': Error: WORKSPACE_READ_ONLY: View-only"))).toBe(true);
    expect(isReadOnlyError(new Error('Network down'))).toBe(false);
  });
});

describe('readOnlyMenu', () => {
  const actions = [{ label: 'Rename' }, { label: 'Delete' }, { label: 'Export…' }, { label: 'Duplicate' }];
  it('keeps only read-only entries for viewers and everything otherwise', () => {
    expect(readOnlyMenu(actions, true).map((a) => a.label)).toEqual(['Export…']);
    expect(readOnlyMenu(actions, false)).toBe(actions);
  });
  it('lets a viewer open folder auth & headers (the modal renders view-only)', () => {
    const folder = [{ label: 'Rename' }, { label: 'Auth & headers…' }, { label: 'Delete' }];
    expect(readOnlyMenu(folder, true).map((a) => a.label)).toEqual(['Auth & headers…']);
  });
  it('lets a viewer open the change history (F4-02: viewers read, restore is hidden)', () => {
    const row = [{ label: 'Rename' }, { label: 'Change history' }, { label: 'Delete' }];
    expect(readOnlyMenu(row, true).map((a) => a.label)).toEqual(['Change history']);
  });
  it('lets a viewer open a collection’s mocks (F3-03: the list renders read-only)', () => {
    const folder = [{ label: 'Rename' }, { label: 'Mocks…' }, { label: 'Delete' }];
    expect(readOnlyMenu(folder, true).map((a) => a.label)).toEqual(['Mocks…']);
  });
});

describe('read-only hint store', () => {
  it('dismisses for the session and a blocked write re-shows it once, with the editor text', () => {
    const s = useReadOnlyHint.getState();
    expect(s.dismissed).toBe(false);
    expect(HINT_TEXT[s.kind]).toBe(HINT_TEXT.default);

    s.dismiss();
    expect(useReadOnlyHint.getState().dismissed).toBe(true);

    let updates = 0;
    const unsub = useReadOnlyHint.subscribe(() => updates++);
    showReadOnlyHint();
    showReadOnlyHint(); // repeated attempts don't stack or re-render
    showReadOnlyHint();
    unsub();
    expect(updates).toBe(1);
    expect(useReadOnlyHint.getState()).toMatchObject({ dismissed: false, kind: 'blocked' });
  });
});

describe('F8-04 plan read-only', () => {
  const plan = {
    personal: [{ id: 'p1', ownerTeamId: null, role: 'OWNER', planReadOnly: true }],
    team: [
      { id: 'v1', ownerTeamId: 't', role: 'VIEWER', planReadOnly: true },
      { id: 'e1', ownerTeamId: 't', role: 'EDITOR', planReadOnly: true },
    ],
  };
  it('personal and team workspaces lock on planReadOnly; viewer stays the cause for a viewer', () => {
    expect(isWorkspaceReadOnly(plan, 'p1')).toBe(true);
    expect(readOnlyCause(plan, 'p1')).toBe('plan');
    expect(readOnlyCause(plan, 'e1')).toBe('plan');
    expect(readOnlyCause(plan, 'v1')).toBe('viewer');
    expect(readOnlyCause(list, 'p1')).toBeNull();
    expect(readOnlyCause(undefined, 'p1')).toBeNull();
  });
});

describe('F8-04 read-only wording by cause', () => {
  it('plan read-only never shows the viewer text', () => {
    expect(readOnlyNote('plan')).toBe(PLAN_READ_ONLY_HINT);
    expect(readOnlyNote('viewer')).toBe(VIEWER_TOOLTIP);
    expect(blockedWriteText('plan')).toBe(PLAN_READ_ONLY_HINT);
    expect(blockedWriteText('viewer')).toBe(HINT_TEXT.blocked);
  });
});

describe('F6 read-only menu', () => {
  it('keeps "Copy link" for read-only rows (reading access is enough) and hides edits', () => {
    const items = [{ label: 'Copy link' }, { label: 'Rename' }, { label: 'Folder access' }];
    expect(readOnlyMenu(items, true).map((i) => i.label)).toEqual(['Copy link']);
    expect(readOnlyMenu(items, false)).toHaveLength(3);
  });
});
