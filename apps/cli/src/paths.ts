// Locates the `volt.db` file that the desktop app maintains. Mirrors the
// platform conventions Electron's app.getPath('userData') uses — so this
// CLI reads from the same file the Chita desktop app writes to.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const APP_DIR_NAME = 'Chita';
/** The app was called Volt before 0.5; an install that has not started Chita yet still has this folder. */
const LEGACY_APP_DIR_NAME = 'Volt';

/** Electron's `app.getPath('appData')` for this platform. */
function appDataDir(): string {
  const home = os.homedir();
  switch (process.platform) {
    case 'darwin':
      return path.join(home, 'Library', 'Application Support');
    case 'win32':
      return process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    default: {
      // Linux + everything else — XDG_CONFIG_HOME or ~/.config
      const xdg = process.env.XDG_CONFIG_HOME;
      return xdg && xdg.length > 0 ? xdg : path.join(home, '.config');
    }
  }
}

/** Equivalent of Electron's `app.getPath('userData')`: <appData>/Chita, or the legacy <appData>/Volt when only that exists. */
export function userDataDir(): string {
  if (process.env.VOLT_USER_DATA) return process.env.VOLT_USER_DATA;
  const base = appDataDir();
  const dir = path.join(base, APP_DIR_NAME);
  const legacy = path.join(base, LEGACY_APP_DIR_NAME);
  return !fs.existsSync(dir) && fs.existsSync(legacy) ? legacy : dir;
}

export function dbPath(): string {
  if (process.env.VOLT_DB) return process.env.VOLT_DB;
  return path.join(userDataDir(), 'volt.db');
}
