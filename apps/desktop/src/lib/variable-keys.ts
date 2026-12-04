/** Names used more than once among the rows (the last row wins at resolve time). */
export function duplicateVariableKeys(rows: Array<{ key: string }>): string[] {
  const seen = new Set<string>();
  const dups = new Set<string>();
  for (const r of rows) {
    const k = r.key.trim();
    if (!k) continue;
    if (seen.has(k)) dups.add(k);
    seen.add(k);
  }
  return [...dups];
}
