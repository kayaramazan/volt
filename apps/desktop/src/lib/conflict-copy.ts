// F5-00 DEF-1: mode-aware copy of the Resolve conflicts dialog
// (docs/decisions/F5-ui.md section 5). Pure strings, no React.
//
// A conflict row is in "overwritten" mode (a pull replaced my edit; button
// "Restore mine") or in "overlap" mode (my newer edit replaced a teammate's
// change; button "Restore theirs"). The dialog picks its description from the
// modes of the rows it lists, using the same `replaced` test as the banner.

export type ConflictMode = 'overwritten' | 'overlap';

export function conflictMode(replaced: unknown): ConflictMode {
  return replaced ? 'overlap' : 'overwritten';
}

/** Dialog description for the modes present in the list; a mixed list is neutral. */
export function conflictsDescription(modes: readonly ConflictMode[]): string {
  const overwritten = modes.includes('overwritten');
  const overlap = modes.includes('overlap');
  if (overwritten && overlap) {
    return 'Some of your edits were replaced by a teammate, and some of your newer edits replaced theirs. Each item says which.';
  }
  if (overlap) {
    return "Your newer edits replaced a teammate's change to the same field. Their earlier value is kept here. Restore theirs to bring it back, or dismiss to keep your version.";
  }
  return "A sync pull replaced your edits below with a teammate's newer version. Restore yours to push them back, or dismiss to keep the teammate's version.";
}

/** Per-item line under the row summary. */
export function conflictItemLine(mode: ConflictMode, who: string | null | undefined): string {
  const name = who && who.trim() ? who.trim() : 'a teammate';
  return mode === 'overlap'
    ? `Your version is current; ${name}'s earlier value is saved`
    : `Replaced by ${name}'s version`;
}

export const CONFLICT_TOOLTIPS = {
  mine: 'Put your version back and sync it',
  theirs: (who: string | null | undefined) =>
    `Put ${who && who.trim() ? `${who.trim()}'s` : "the teammate's"} earlier version back and sync it`,
  dismiss: 'Keep the current version and remove this entry',
} as const;
