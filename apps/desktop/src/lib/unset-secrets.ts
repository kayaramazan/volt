// F1-04 send flow for secrets with no value on this device (docs/decisions/F1-ui.md).
//
// The first Send that uses an unset secret shows the inline strip instead of
// sending; once the strip was shown for a variable, later Sends go through.
// Session-only memory, bounded: it never grows past MAX_REMEMBERED names.

const MAX_REMEMBERED = 200;
const shown = new Set<string>();

/**
 * Names among `unset` the strip has not been shown for yet this session, and
 * marks them as shown. Empty result = send now.
 */
export function holdSendFor(unset: string[]): string[] {
  const fresh = unset.filter((n) => !shown.has(n));
  if (fresh.length === 0) return [];
  if (shown.size + fresh.length > MAX_REMEMBERED) shown.clear();
  for (const n of fresh) shown.add(n);
  return fresh;
}

/** Test hook. */
export function resetUnsetSecretMemory(): void {
  shown.clear();
}
