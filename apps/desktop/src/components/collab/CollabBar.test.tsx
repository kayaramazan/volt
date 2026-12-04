// @vitest-environment node
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// useData reads window.volt at import time; the markup tests never call it.
vi.hoisted(() => {
  (globalThis as unknown as { window: unknown }).window = { volt: {} };
});

// zustand renders its initial state on the server; the markup tests need the live one.
vi.mock('@/stores/collab', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/stores/collab')>();
  const hook = ((selector: (s: ReturnType<typeof real.useCollab.getState>) => unknown) =>
    selector(real.useCollab.getState())) as typeof real.useCollab;
  return { ...real, useCollab: Object.assign(hook, real.useCollab) };
});

import { useCollab } from '@/stores/collab';
import { CommentsButton, NotificationsBell, PresenceGroup } from './CollabBar';

const WS = '11111111-1111-4111-8111-111111111111';
const ROW = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const U1 = '22222222-2222-4222-8222-222222222222';
const U2 = '33333333-3333-4333-8333-333333333333';

function render(node: React.ReactNode, signedIn = true) {
  const qc = new QueryClient();
  qc.setQueryData(['auth-status'], { loggedIn: signedIn });
  qc.setQueryData(['collab-members', WS], [
    { id: U1, name: 'Ayse' },
    { id: U2, name: 'Mehmet' },
  ]);
  qc.setQueryData(['workspaces'], { personal: [], team: [{ id: WS, role: 'EDITOR', ownerTeamId: 't' }] });
  return renderToStaticMarkup(<QueryClientProvider client={qc}>{node}</QueryClientProvider>);
}

beforeEach(() => useCollab.getState().reset());

describe('notifications bell', () => {
  it('is hidden signed out and while the server has no notifications', () => {
    expect(render(<NotificationsBell />, false)).toBe('');
    expect(render(<NotificationsBell />)).toBe('');
  });

  it('is hidden when the server answers but no workspace has collaboration (Free team)', () => {
    useCollab.getState().apply({ type: 'collab:flags', collab: [], gated: [WS] });
    useCollab.getState().apply({ type: 'collab:unread', count: 2, available: true });
    expect(render(<NotificationsBell />)).toBe('');
  });

  it('shows the count in the label and a 9+ pill', () => {
    useCollab.getState().apply({ type: 'collab:flags', collab: [WS], gated: [] });
    useCollab.getState().apply({ type: 'collab:unread', count: 3, available: true });
    expect(render(<NotificationsBell />)).toContain('aria-label="Notifications, 3 unread"');
    useCollab.getState().apply({ type: 'collab:unread', count: 14, available: true });
    const html = render(<NotificationsBell />);
    expect(html).toContain('9+');
    expect(html).toContain('aria-live="polite"');
    useCollab.getState().apply({ type: 'collab:unread', count: 0, available: true });
    expect(render(<NotificationsBell />)).not.toContain('9+');
  });
});

describe('comments button', () => {
  const btn = <CommentsButton workspaceId={WS} table="request" rowId={ROW} name="Get users" />;

  it('renders nothing without collaboration, signed out, or in a personal / old-backend workspace', () => {
    expect(render(btn)).toBe('');
    useCollab.getState().apply({ type: 'collab:flags', collab: [WS], gated: [] });
    expect(render(btn, false)).toBe('');
  });

  it('shows Comments where on and a locked entry where the plan lacks it', () => {
    useCollab.getState().apply({ type: 'collab:flags', collab: [WS], gated: [] });
    expect(render(btn)).toContain('aria-label="Comments"');
    useCollab.getState().apply({ type: 'collab:flags', collab: [], gated: [WS] });
    const html = render(btn);
    expect(html).toContain('Comments (Business plan)');
    expect(html).toContain('available on the Business plan');
  });
});

describe('presence group', () => {
  const group = <PresenceGroup workspaceId={WS} rowId={ROW} what="request" />;

  it('renders nothing when nobody else has the row open', () => {
    expect(render(group)).toBe('');
    useCollab.getState().apply({ type: 'collab:presence', workspaceId: WS, byRow: { [ROW]: [] } });
    expect(render(group)).toBe('');
  });

  it('shows initials, the sentence and the edit warning for editors', () => {
    useCollab.getState().apply({ type: 'collab:presence', workspaceId: WS, byRow: { [ROW]: [U1, U2] } });
    const html = render(group);
    expect(html).toContain('Ayse and Mehmet are viewing this request. Edits sync when you save.');
    expect(html).toContain('>A<');
    expect(html).toContain('>M<');
  });

  it('collapses more than three into +N and ignores another workspace', () => {
    useCollab.getState().apply({ type: 'collab:presence', workspaceId: WS, byRow: { [ROW]: [U1, U2, 'x', 'y', 'z'] } });
    expect(render(group)).toContain('+2');
    expect(render(<PresenceGroup workspaceId="other" rowId={ROW} what="request" />)).toBe('');
  });
});

describe('collab store', () => {
  it('hydrates, applies events and resets', () => {
    const s = useCollab.getState();
    s.hydrate({ collab: [WS], gated: [], available: true, unread: 2 });
    expect(useCollab.getState().collab.has(WS)).toBe(true);
    expect(useCollab.getState().unread).toBe(2);
    useCollab.getState().reset();
    expect(useCollab.getState().collab.size).toBe(0);
    expect(useCollab.getState().available).toBe(false);
  });
});
