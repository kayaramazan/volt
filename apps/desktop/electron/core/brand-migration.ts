// Volt → Chita rename: carry existing installs over (packaged builds only).
//
// What changes on disk with the new product name:
//   • userData: Electron derives it from productName, so the default moves
//     from <appData>/Volt to <appData>/Chita. The old folder (database,
//     secrets fallback, widget favourites, plugins) is renamed once.
//   • macOS bundle: a 0.4.x app updates itself by swapping the bundle in
//     place, so after that update the new app still lives at …/Volt.app. It
//     renames itself to Chita.app once and relaunches from there.
//
// Kept on purpose (existing installs and update checks depend on them): the
// bundle id dev.volt.app, the widget App Group, the keychain service name, the
// volt.db file name and the legacy volt:// scheme.

import type fs from 'node:fs';

export const APP_DIR_NAME = 'Chita';
export const LEGACY_APP_DIR_NAME = 'Volt';
const BUNDLE_NAME = `${APP_DIR_NAME}.app`;
const LEGACY_BUNDLE_NAME = `${LEGACY_APP_DIR_NAME}.app`;

/** The fs calls used here; main.ts passes node:fs (injected, and no node:path, so this stays unit-testable). */
type Fs = Pick<typeof fs, 'existsSync' | 'renameSync' | 'accessSync'>;
const W_OK = 2; // fs.constants.W_OK

/** Join onto a directory using its own separator (Windows appData uses backslashes). */
function joinDir(dir: string, name: string): string {
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
  return dir.endsWith(sep) ? dir + name : dir + sep + name;
}

/**
 * The userData folder to use. Renames <appData>/Volt to <appData>/Chita when
 * only the old one exists; if that fails (e.g. the old app is still running
 * on Windows), keeps using the old folder so no data goes missing.
 */
export function resolveUserDataDir(appData: string, fsx: Fs): string {
  const next = joinDir(appData, APP_DIR_NAME);
  const legacy = joinDir(appData, LEGACY_APP_DIR_NAME);
  if (fsx.existsSync(next) || !fsx.existsSync(legacy)) return next;
  try {
    fsx.renameSync(legacy, next);
    return next;
  } catch {
    return legacy;
  }
}

/**
 * macOS: when the running bundle is …/Volt.app (updated in place from 0.4.x),
 * rename it to …/Chita.app. Returns the new executable path to relaunch, or
 * null when nothing was renamed (already Chita.app, a Chita.app already sits
 * next to it, read-only location, translocated, or the rename failed).
 */
export function relocateLegacyBundle(exePath: string, fsx: Fs): string | null {
  // <dir>/Volt.app/Contents/MacOS/<exe>
  const marker = `/${LEGACY_BUNDLE_NAME}/Contents/MacOS/`;
  const at = exePath.lastIndexOf(marker);
  if (at < 0) return null;
  const parent = exePath.slice(0, at);
  const bundle = `${parent}/${LEGACY_BUNDLE_NAME}`;
  if (bundle.includes('/AppTranslocation/') || bundle.startsWith('/Volumes/')) return null;
  const target = `${parent}/${BUNDLE_NAME}`;
  if (fsx.existsSync(target)) return null;
  try {
    fsx.accessSync(parent || '/', W_OK);
    fsx.renameSync(bundle, target);
  } catch {
    return null;
  }
  return target + exePath.slice(bundle.length);
}
