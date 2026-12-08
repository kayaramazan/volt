import { describe, expect, it } from 'vitest';
import { relocateLegacyBundle } from './brand-migration';

/** In-memory fs: a set of existing paths; renames move a path and everything under it. */
function memFs(paths: string[], opts: { failRename?: boolean; readOnly?: boolean } = {}) {
  const set = new Set(paths);
  return {
    set,
    existsSync: (p: string) => set.has(String(p)),
    accessSync: () => {
      if (opts.readOnly) throw new Error('EACCES');
    },
    renameSync: (a: string, b: string) => {
      if (opts.failRename) throw new Error('EBUSY');
      for (const p of [...set]) {
        if (p === a || p.startsWith(`${a}/`)) {
          set.delete(p);
          set.add(b + p.slice(a.length));
        }
      }
    },
  } as never as Parameters<typeof relocateLegacyBundle>[1] & { set: Set<string> };
}

describe('relocateLegacyBundle', () => {
  const exe = '/Applications/Volt.app/Contents/MacOS/Chita';
  it('renames Volt.app to Chita.app and returns the new executable', () => {
    const fsx = memFs(['/Applications/Volt.app', exe]);
    expect(relocateLegacyBundle(exe, fsx)).toBe('/Applications/Chita.app/Contents/MacOS/Chita');
    expect(fsx.set.has('/Applications/Chita.app')).toBe(true);
  });
  it('does nothing for Chita.app, next to an existing Chita.app, read-only or translocated', () => {
    expect(relocateLegacyBundle('/Applications/Chita.app/Contents/MacOS/Chita', memFs([]))).toBeNull();
    expect(relocateLegacyBundle(exe, memFs(['/Applications/Volt.app', '/Applications/Chita.app']))).toBeNull();
    expect(relocateLegacyBundle(exe, memFs(['/Applications/Volt.app'], { readOnly: true }))).toBeNull();
    expect(relocateLegacyBundle('/private/var/folders/x/AppTranslocation/y/d/Volt.app/Contents/MacOS/Chita', memFs([]))).toBeNull();
    expect(relocateLegacyBundle(exe, memFs(['/Applications/Volt.app'], { failRename: true }))).toBeNull();
  });
});
