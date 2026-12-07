import { describe, expect, it } from 'vitest';
import { relocateLegacyBundle, resolveUserDataDir } from './brand-migration';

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
  } as never as Parameters<typeof resolveUserDataDir>[1] & { set: Set<string> };
}

describe('resolveUserDataDir', () => {
  const base = '/Users/u/Library/Application Support';
  it('renames the old Volt folder to Chita once', () => {
    const fsx = memFs([`${base}/Volt`, `${base}/Volt/volt.db`]);
    expect(resolveUserDataDir(base, fsx)).toBe(`${base}/Chita`);
    expect(fsx.set.has(`${base}/Chita/volt.db`)).toBe(true);
    expect(fsx.set.has(`${base}/Volt`)).toBe(false);
  });
  it('uses Chita when it already exists, leaving a stray Volt folder alone', () => {
    const fsx = memFs([`${base}/Volt`, `${base}/Chita`]);
    expect(resolveUserDataDir(base, fsx)).toBe(`${base}/Chita`);
    expect(fsx.set.has(`${base}/Volt`)).toBe(true);
  });
  it('fresh install: Chita', () => {
    expect(resolveUserDataDir(base, memFs([]))).toBe(`${base}/Chita`);
  });
  it('keeps the old folder when the rename fails', () => {
    expect(resolveUserDataDir(base, memFs([`${base}/Volt`], { failRename: true }))).toBe(`${base}/Volt`);
  });
});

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

describe('Windows appData', () => {
  it('joins with backslashes', () => {
    const base = 'C:\\Users\\u\\AppData\\Roaming';
    const fsx = memFs([`${base}\\Volt`]);
    expect(resolveUserDataDir(base, fsx)).toBe(`${base}\\Chita`);
  });
});
