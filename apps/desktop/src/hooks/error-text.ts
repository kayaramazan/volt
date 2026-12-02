/**
 * Main prefixes cap errors with a machine code ("MOCKS_TOO_LARGE: A collection
 * can hold at most 100 mocks."): the renderer matches on the code, a toast
 * shows only the sentence. Also drops Electron's "Error invoking remote
 * method" wrapper. Returns `err` unchanged when there is nothing to strip.
 */
export function withoutErrorCode(err: unknown): unknown {
  const msg = err instanceof Error ? err.message : typeof err === 'string' ? err : null;
  if (msg == null) return err;
  const clean = msg
    .replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    .replace(/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+: /, '');
  return clean === msg ? err : new Error(clean);
}
