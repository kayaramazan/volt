// Locates the `volt.db` file that the desktop app maintains. Mirrors the
// platform conventions Electron's app.getPath('userData') uses — so this
// CLI reads from the same file the Chita desktop app writes to.

import os from 'node:os';
import path from 'node:path';

/** The desktop app's data folder follows its package.json "name" (@volt/desktop), not the product name. */
const APP_DIR = ['@volt', 'desktop'];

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

/** Equivalent of Electron's `app.getPath('userData')`. */
export function userDataDir(): string {
  if (process.env.VOLT_USER_DATA) return process.env.VOLT_USER_DATA;
  return path.join(appDataDir(), ...APP_DIR);
}

export function dbPath(): string {
  if (process.env.VOLT_DB) return process.env.VOLT_DB;
  return path.join(userDataDir(), 'volt.db');
}
