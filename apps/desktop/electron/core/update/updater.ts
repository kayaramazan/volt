// Self-update from GitHub Releases.
//
// Why not electron-updater? On macOS it goes through Squirrel.Mac, which only
// accepts an update whose code signature satisfies the running app's
// designated requirement — in practice a Developer ID-signed, notarized
// pipeline. Chita is signed with personal development certificates and built
// on different machines, so we do the macOS flow ourselves:
//
//   1. GET /repos/<owner>/<repo>/releases → newest non-draft, non-prerelease
//      release whose tag carries a semver higher than app.getVersion().
//   2. Download its macOS .zip asset (HTTPS from github.com) into userData.
//   3. `ditto -x -k` it, then verify the bundle: `codesign --verify --deep
//      --strict`, same CFBundleIdentifier, CFBundleShortVersionString equals
//      the release version.
//   4. On "Restart" (or on quit when auto-update is on) a detached shell
//      script waits for this process to exit, swaps the bundle in place
//      (keeping a backup until the copy succeeds) and relaunches it.
//
// Windows/Linux: check only — "Download" opens the release page.

import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { app, BrowserWindow, shell } from 'electron';

import { getState, setState } from '../db/queries';

const execFileP = promisify(execFile);

/** Public repository the installers are published to (.github/workflows/release.yml). The source repository is private. */
export const UPDATE_REPO = 'kayaramazan/chita-releases';
// Unchanged by the Volt → Chita rename: 0.4.x apps only accept an update with this id.
const BUNDLE_ID = 'dev.volt.app';
const FIRST_CHECK_DELAY_MS = 15_000;
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
const AUTO_KEY = 'update.auto';

export type UpdateState =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'error';

export interface UpdateStatus {
  state: UpdateState;
  currentVersion: string;
  latestVersion?: string;
  releaseName?: string;
  releaseUrl?: string;
  releaseNotes?: string;
  /** 0..1 while downloading. */
  progress?: number;
  error?: string;
  lastCheckedAt?: number;
  /** Download + install automatically (install happens on quit/restart). */
  autoUpdate: boolean;
  /** False when Chita can't replace its own bundle (dev build, non-macOS, read-only location). */
  canInstall: boolean;
}

interface ReleaseInfo {
  version: string;
  name: string;
  url: string;
  notes: string;
  assetUrl: string | null;
  assetName: string | null;
}

let status: UpdateStatus = {
  state: 'idle',
  currentVersion: app.getVersion(),
  autoUpdate: true,
  canInstall: false,
};
let release: ReleaseInfo | null = null;
let readyAppPath: string | null = null;
let checkTimer: NodeJS.Timeout | null = null;
let inFlight: Promise<UpdateStatus> | null = null;
let installing = false;

// ─────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────

export function getUpdateStatus(): UpdateStatus {
  return status;
}

export function initUpdater() {
  status = {
    ...status,
    autoUpdate: getState(AUTO_KEY) !== '0',
    canInstall: computeCanInstall(),
  };
  if (!app.isPackaged) return; // dev builds never self-update
  setTimeout(() => void runScheduledCheck(), FIRST_CHECK_DELAY_MS);
  checkTimer = setInterval(() => void runScheduledCheck(), CHECK_INTERVAL_MS);
}

export function stopUpdater() {
  if (checkTimer) clearInterval(checkTimer);
  checkTimer = null;
}

export function setAutoUpdate(enabled: boolean): UpdateStatus {
  setState(AUTO_KEY, enabled ? '1' : '0');
  update({ autoUpdate: enabled });
  if (enabled && status.state === 'available' && status.canInstall) void downloadUpdate();
  return status;
}

/** Look for a newer release. Safe to call concurrently. */
export function checkForUpdates(): Promise<UpdateStatus> {
  if (status.state === 'downloading' || status.state === 'ready') return Promise.resolve(status);
  if (inFlight) return inFlight;
  inFlight = (async () => {
    update({ state: 'checking', error: undefined });
    try {
      const latest = await fetchLatestRelease();
      const lastCheckedAt = Date.now();
      if (!latest || compareVersions(latest.version, status.currentVersion) <= 0) {
        release = null;
        update({ state: 'up-to-date', lastCheckedAt, latestVersion: latest?.version });
      } else {
        release = latest;
        update({
          state: 'available',
          lastCheckedAt,
          latestVersion: latest.version,
          releaseName: latest.name,
          releaseUrl: latest.url,
          releaseNotes: latest.notes,
          canInstall: computeCanInstall() && !!latest.assetUrl,
        });
      }
    } catch (err) {
      update({ state: 'error', error: errMsg(err), lastCheckedAt: Date.now() });
    }
    return status;
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Download + verify the release. Non-installable platforms open the release page instead. */
export async function downloadUpdate(): Promise<UpdateStatus> {
  if (!release) return status;
  if (!status.canInstall || !release.assetUrl) {
    await shell.openExternal(release.url);
    return status;
  }
  if (status.state === 'downloading' || status.state === 'ready') return status;

  const rel = release;
  update({ state: 'downloading', progress: 0, error: undefined });
  const workDir = path.join(app.getPath('userData'), 'updates');
  try {
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.mkdirSync(workDir, { recursive: true });
    const zipPath = path.join(workDir, `Chita-${rel.version}.zip`);
    await downloadTo(rel.assetUrl!, zipPath, (p) => update({ progress: p }));

    const extractDir = path.join(workDir, 'extracted');
    fs.mkdirSync(extractDir);
    await execFileP('/usr/bin/ditto', ['-x', '-k', zipPath, extractDir]);
    fs.rmSync(zipPath, { force: true });

    const appPath = findAppBundle(extractDir);
    if (!appPath) throw new Error('The release archive does not contain Chita.app.');
    await verifyBundle(appPath, rel.version);

    readyAppPath = appPath;
    update({ state: 'ready', progress: 1 });
  } catch (err) {
    fs.rmSync(workDir, { recursive: true, force: true });
    update({ state: 'error', error: `Update failed: ${errMsg(err)}`, progress: undefined });
  }
  return status;
}

/** Swap the bundle and relaunch. Returns false when nothing is ready. */
export function installAndRestart(): boolean {
  if (!spawnInstaller(true)) return false;
  // Let the app shut down normally (DB close, sync stop) — the script waits.
  setImmediate(() => app.quit());
  return true;
}

/** Called from before-quit: apply a downloaded update without relaunching. */
export function installOnQuit() {
  if (status.autoUpdate) spawnInstaller(false);
}

// ─────────────────────────────────────────────────────────
// Internals
// ─────────────────────────────────────────────────────────

async function runScheduledCheck() {
  const s = await checkForUpdates();
  if (s.state === 'available' && s.autoUpdate && s.canInstall) await downloadUpdate();
}

function update(patch: Partial<UpdateStatus>) {
  status = { ...status, ...patch };
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('volt:event', { kind: 'update:status', status });
  }
}

/** The running .app bundle, or null outside a packaged macOS build. */
function currentBundlePath(): string | null {
  if (process.platform !== 'darwin' || !app.isPackaged) return null;
  // <Chita.app>/Contents/MacOS/Chita
  const bundle = path.resolve(app.getPath('exe'), '..', '..', '..');
  return bundle.endsWith('.app') ? bundle : null;
}

function computeCanInstall(): boolean {
  const bundle = currentBundlePath();
  if (!bundle) return false;
  // App Translocation / mounted DMG → read-only; the user must move Chita to
  // /Applications first.
  if (bundle.includes('/AppTranslocation/') || bundle.startsWith('/Volumes/')) return false;
  try {
    fs.accessSync(path.dirname(bundle), fs.constants.W_OK);
    fs.accessSync(bundle, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function spawnInstaller(relaunch: boolean): boolean {
  if (installing || status.state !== 'ready' || !readyAppPath) return false;
  const target = currentBundlePath();
  if (!target || !fs.existsSync(readyAppPath)) return false;
  installing = true;

  const script = path.join(app.getPath('userData'), 'updates', 'install.sh');
  fs.writeFileSync(
    script,
    `#!/bin/bash
# Chita self-update: wait for the old process, swap the bundle, relaunch.
PID="$1"; NEW="$2"; TARGET="$3"; RELAUNCH="$4"; WORK="$5"
for _ in $(seq 1 300); do kill -0 "$PID" 2>/dev/null || break; sleep 0.2; done
BACKUP="$TARGET.update-backup"
rm -rf "$BACKUP"
if mv "$TARGET" "$BACKUP" && /usr/bin/ditto "$NEW" "$TARGET"; then
  rm -rf "$BACKUP"
else
  rm -rf "$TARGET"; mv "$BACKUP" "$TARGET"
fi
/usr/bin/xattr -dr com.apple.quarantine "$TARGET" 2>/dev/null
rm -rf "$WORK/extracted"
[ "$RELAUNCH" = "1" ] && /usr/bin/open "$TARGET"
exit 0
`,
    { mode: 0o755 },
  );
  const child = spawn(
    '/bin/bash',
    [script, String(process.pid), readyAppPath, target, relaunch ? '1' : '0', path.dirname(script)],
    { detached: true, stdio: 'ignore' },
  );
  child.unref();
  return true;
}

async function fetchLatestRelease(): Promise<ReleaseInfo | null> {
  const res = await fetch(`https://api.github.com/repos/${UPDATE_REPO}/releases?per_page=20`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Chita-Updater' },
  });
  if (!res.ok) throw new Error(`GitHub responded ${res.status} ${res.statusText}`);
  const list = (await res.json()) as Array<{
    tag_name: string;
    name: string | null;
    html_url: string;
    body: string | null;
    draft: boolean;
    prerelease: boolean;
    assets: Array<{ name: string; browser_download_url: string }>;
  }>;

  let best: ReleaseInfo | null = null;
  for (const r of list) {
    if (r.draft || r.prerelease) continue;
    const version = parseVersion(r.tag_name);
    if (!version) continue;
    if (best && compareVersions(version, best.version) <= 0) continue;
    const asset = pickMacAsset(r.assets);
    best = {
      version,
      name: r.name || `Chita ${version}`,
      url: r.html_url,
      notes: (r.body ?? '').slice(0, 4000),
      assetUrl: asset?.browser_download_url ?? null,
      assetName: asset?.name ?? null,
    };
  }
  return best;
}

function pickMacAsset(assets: Array<{ name: string; browser_download_url: string }>) {
  const zips = assets.filter((a) => /\.zip$/i.test(a.name) && /(mac|darwin)/i.test(a.name));
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  return (
    zips.find((a) => /universal/i.test(a.name)) ??
    zips.find((a) => a.name.toLowerCase().includes(arch)) ??
    zips[0] ??
    null
  );
}

async function downloadTo(url: string, dest: string, onProgress: (p: number) => void) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Chita-Updater' }, redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status})`);
  const total = Number(res.headers.get('content-length')) || 0;
  const out = fs.createWriteStream(dest);
  const reader = res.body.getReader();
  let received = 0;
  let lastReport = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()));
      if (total && Date.now() - lastReport > 250) {
        lastReport = Date.now();
        onProgress(Math.min(received / total, 0.99));
      }
    }
  } finally {
    await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
  }
  if (total && received !== total) throw new Error('Download was interrupted.');
}

function findAppBundle(dir: string): string | null {
  for (const name of fs.readdirSync(dir)) {
    if (name.endsWith('.app')) return path.join(dir, name);
  }
  return null;
}

async function verifyBundle(appPath: string, expectedVersion: string) {
  try {
    await execFileP('/usr/bin/codesign', ['--verify', '--deep', '--strict', appPath]);
  } catch (err) {
    throw new Error(`code signature check failed (${errMsg(err).split('\n')[0]})`);
  }
  const plist = path.join(appPath, 'Contents', 'Info.plist');
  const read = async (key: string) =>
    (await execFileP('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist])).stdout.trim();
  const id = await read('CFBundleIdentifier');
  if (id !== BUNDLE_ID) throw new Error(`unexpected bundle id "${id}"`);
  const version = await read('CFBundleShortVersionString');
  if (version !== expectedVersion) {
    throw new Error(`archive contains version ${version}, release says ${expectedVersion}`);
  }
}

/** "desktop-1.2.3" / "v1.2.3" / "1.2.3" → "1.2.3". */
export function parseVersion(tag: string): string | null {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(tag);
  return m ? `${m[1]}.${m[2]}.${m[3]}` : null;
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
