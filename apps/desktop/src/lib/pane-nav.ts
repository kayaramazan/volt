// Selection logic for the two-pane Teams and Settings windows.

export const TEAM_KEY_PREFIX = 'team:';

export type TeamsView =
  | { kind: 'team'; id: string }
  | { kind: 'join' }
  | { kind: 'create' }
  | { kind: 'empty' };

export const teamKey = (id: string) => `${TEAM_KEY_PREFIX}${id}`;

/**
 * Resolve the stored nav selection against the current team list: a removed
 * or unknown team falls back to the first team, or the empty state.
 */
export function resolveTeamsView(selected: string | null, teamIds: readonly string[]): TeamsView {
  if (selected === 'join') return { kind: 'join' };
  if (selected === 'create') return { kind: 'create' };
  if (selected?.startsWith(TEAM_KEY_PREFIX)) {
    const id = selected.slice(TEAM_KEY_PREFIX.length);
    if (teamIds.includes(id)) return { kind: 'team', id };
  }
  return teamIds.length > 0 ? { kind: 'team', id: teamIds[0]! } : { kind: 'empty' };
}

export const viewKey = (v: TeamsView): string => (v.kind === 'team' ? teamKey(v.id) : v.kind);

/** A section value from the nav, or the fallback when it is not a known section. */
export function pickSection<T extends string>(value: string, sections: readonly T[], fallback: T): T {
  return (sections as readonly string[]).includes(value) ? (value as T) : fallback;
}
