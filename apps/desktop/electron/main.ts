// Electron main process bootstrap.
//
// Lifecycle:
//   1. App ready → open DB
//   2. Restore session from keychain (validates with backend if reachable)
//   3. Create main window with strict security settings
//   4. Register IPC handlers
//   5. Start sync engine (2s after window appears, so UI is unblocked)
//   6. Wire up quit handlers

import { app, BrowserWindow, dialog, Menu, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

import { closeDb, getDb } from './core/db/connection';
import { scheduleHistoryBodyCleanup } from './core/db/queries';
import { restoreSession } from './core/auth/manager';
import { registerIpcHandlers } from './ipc/handlers';
import { bootMockServer } from './core/mock/server';
import { startMcpServer, stopMcpServer } from './core/mcp/server';
import { loadAllPlugins } from './core/plugins/runtime';
import { startSync, stopSync } from './core/sync/engine';
import { initWidgetBridge, whenRendererReady } from './core/widget/bridge';
import { deepLinks } from './core/deeplink-main';
import { attachCollabWindow } from './core/collab/ipc';
import { APP_SCHEMES, voltUrlsFromArgv } from './core/deeplink';
import { relocateLegacyBundle } from './core/brand-migration';
import { watchChildProcesses, watchWindow, writeLog } from './core/crash-log';
import { flushCookies } from './core/http/network';
import {
  checkForUpdates,
  downloadUpdate,
  initUpdater,
  installAndRestart,
  installOnQuit,
  stopUpdater,
} from './core/update/updater';

const isDev = !app.isPackaged;
const VITE_DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL;

// Performance: enable V8 cache for renderer code (faster cold start).
app.commandLine.appendSwitch('disk-cache-size', '52428800'); // 50 MB

// Optional data-folder override (e.g. run a dev build next to the installed
// app without fighting over the single-instance lock or the same SQLite DB).
// Must run before the lock and before anything reads app.getPath('userData').
if (process.env.VOLT_USER_DATA_DIR) {
  app.setPath('userData', process.env.VOLT_USER_DATA_DIR);
} else if (app.isPackaged && process.platform === 'darwin') {
  // Volt → Chita: a 0.4.x update leaves the new app at …/Volt.app; rename it
  // once and start again from Chita.app (core/brand-migration.ts). The data
  // folder needs nothing: it comes from package.json "name" (@volt/desktop).
  const relocated = relocateLegacyBundle(process.execPath, fs);
  if (relocated) {
    app.relaunch({ execPath: relocated, args: process.argv.slice(1) });
    app.exit(0);
  }
}

// Single-instance lock — second launch focuses existing window instead of duplicating.
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
  process.exit(0);
}

let mainWindow: BrowserWindow | null = null;

// volt:// deep links (widget run/open, invite, reset, verify). macOS delivers
// them via open-url, which can fire before the app is ready (when the link
// launched Chita); Windows/Linux pass them in argv (first launch and
// second-instance). The router queues up to 4 until the renderer is ready.
app.on('open-url', (event, url) => {
  event.preventDefault();
  deepLinks.handle(url);
});
for (const url of voltUrlsFromArgv(process.argv)) deepLinks.handle(url);
if (app.isPackaged) {
  for (const scheme of APP_SCHEMES) {
    if (!app.isDefaultProtocolClient(scheme)) app.setAsDefaultProtocolClient(scheme);
  }
}

app.on('second-instance', (_event, argv) => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
  for (const url of voltUrlsFromArgv(argv)) deepLinks.handle(url);
});

// Dev builds run the stock Electron binary, so the dock/taskbar shows the
// Electron logo. Use the Chita icon there too; packaged builds get it from the
// bundle (build/icon.icns / icon.png via electron-builder).
const DEV_ICON_PATH = path.join(__dirname, '../build/icon.png');
if (!app.isPackaged && process.platform === 'darwin') {
  app.whenReady().then(() => {
    try {
      app.dock?.setIcon(DEV_ICON_PATH);
    } catch {
      /* icon missing in a partial checkout — keep the default */
    }
  });
}

// macOS: re-create window when clicking dock icon if no windows open.
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createMainWindow();
  }
});

// On non-macOS, quit when all windows closed.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  flushCookies();
  // A downloaded update is applied after we exit (auto-update on).
  installOnQuit();
  stopUpdater();
  stopSync();
  stopMcpServer();
  closeDb();
});

// ─────────────────────────────────────────────────────────
// Boot
// ─────────────────────────────────────────────────────────

app.whenReady().then(async () => {
  writeLog('start', `Chita ${app.getVersion()} (${process.platform} ${process.arch}, Electron ${process.versions.electron})`);
  watchChildProcesses();
  // Set strict CSP via session
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          isDev
            ? "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: ws: http://localhost:*"
            : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' https:; font-src 'self'",
        ],
      },
    });
  });

  // Initialize DB lazily — getDb() opens on first access
  getDb();

  // Register IPC handlers BEFORE creating window so renderer can call them immediately
  registerIpcHandlers();

  // Restore previous session (best-effort, doesn't block window creation)
  void restoreSession();

  createMainWindow();

  void initWidgetBridge({
    getWindow: () => mainWindow ?? createMainWindow(),
  }).catch((e) => console.warn('[widget] bridge init failed:', (e as Error).message));
  // Independent of the widget bridge: links are processed once the renderer
  // has announced itself (widget:ready), even if the bridge failed to start.
  void whenRendererReady().then(() => deepLinks.setReady());

  // Sync starts 2s after window so UI is responsive first.
  setTimeout(() => {
    startSync();
  }, 2000);

  // GitHub Releases update check (packaged builds only).
  initUpdater();

  // Local MCP server for AI agents (127.0.0.1 only). Needs the DB and IPC
  // handlers; send_request waits for the renderer on its own.
  void startMcpServer();

  // Mock server boots on the same timer iff the user previously left it on.
  setTimeout(() => {
    void bootMockServer();
  }, 2500);

  // Plugins are cheap to load (just synchronous vm evals), so we do them
  // eagerly so the renderer has the list available the moment a user opens
  // the Plugins panel or the Transform dropdown.
  try {
    loadAllPlugins();
  } catch {
    // Failure is non-fatal — the plugin folder might not exist yet on a
    // fresh install. The Plugins modal will show "0 loaded" and the user
    // can hit Reload after dropping files in.
  }
});

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'Chita',
    // Window/taskbar icon on Windows/Linux in dev (packaged builds embed it).
    ...(!app.isPackaged && process.platform !== 'darwin' ? { icon: DEV_ICON_PATH } : {}),
    backgroundColor: '#0a0a0a',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    show: false, // wait for ready-to-show to avoid flicker
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      // CRITICAL SECURITY SETTINGS — never disable these
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      // Allow CodeMirror to use eval-free editor (no unsafe-eval needed in prod CSP)
    },
  });
  mainWindow = win;
  watchWindow(win);
  attachCollabWindow(win); // F5: visibility and sleep clear / restore presence

  // Install a custom menu so we can override Cmd/Ctrl+W to close the active
  // tab instead of the window. We also wire Cmd/Ctrl+Shift+W to "Close window"
  // for parity with browser conventions.
  installAppMenu(mainWindow);

  // Load app
  if (VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(VITE_DEV_SERVER_URL);
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
    // F0.5 P-04 one-off history body cleanup: after the first window, batched.
    scheduleHistoryBodyCleanup();
  });

  // The renderer leaves room for the macOS window buttons except in full
  // screen (hooks/useMacTrafficLights.ts); also resend after a reload.
  const sendFullScreen = () => {
    if (!win.isDestroyed()) win.webContents.send('volt:event', { kind: 'window:fullscreen', on: win.isFullScreen() });
  };
  win.on('enter-full-screen', sendFullScreen);
  win.on('leave-full-screen', sendFullScreen);
  win.webContents.on('did-finish-load', sendFullScreen);

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  // Open external links in OS browser, not new Electron windows.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // Forbid navigation away from the app
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = VITE_DEV_SERVER_URL && url.startsWith(VITE_DEV_SERVER_URL);
    const isFileUrl = url.startsWith('file://');
    if (!allowed && !isFileUrl) {
      event.preventDefault();
    }
  });

  return win;
}

/**
 * Custom application menu. Replaces the default macOS Cmd+W "Close Window"
 * with a Cmd+W "Close Tab" that dispatches a `volt:event` to the renderer.
 * Cmd+Shift+W keeps the window-close path available.
 */
function installAppMenu(win: BrowserWindow) {
  const isMac = process.platform === 'darwin';
  const sendCloseTab = () => {
    win.webContents.send('volt:event', { kind: 'menu:close-current-tab' });
  };

  const fileSubmenu: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'Close Tab',
      accelerator: 'CommandOrControl+W',
      click: sendCloseTab,
    },
    {
      label: 'Close Window',
      accelerator: 'CommandOrControl+Shift+W',
      role: 'close',
    },
  ];

  const template: Electron.MenuItemConstructorOptions[] = [];
  if (isMac) {
    template.push({
      label: app.name,
      submenu: [
        { role: 'about' },
        { label: 'Check for Updates…', click: () => void checkForUpdatesInteractive(win) },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    });
  }

  template.push({ label: 'File', submenu: fileSubmenu });
  template.push({
    label: 'Edit',
    submenu: [
      { role: 'undo' },
      { role: 'redo' },
      { type: 'separator' },
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      { role: 'selectAll' },
    ],
  });
  template.push({
    label: 'View',
    submenu: [
      { role: 'reload' },
      { role: 'forceReload' },
      { role: 'toggleDevTools' },
      { type: 'separator' },
      { role: 'resetZoom' },
      { role: 'zoomIn' },
      { role: 'zoomOut' },
      { type: 'separator' },
      { role: 'togglefullscreen' },
    ],
  });
  template.push({
    label: 'Window',
    submenu: [
      { role: 'minimize' },
      { role: 'zoom' },
      ...(isMac
        ? [
            { type: 'separator' as const },
            { role: 'front' as const },
            { type: 'separator' as const },
            { role: 'window' as const },
          ]
        : [{ role: 'close' as const }]),
    ],
  });

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** Menu "Check for Updates…": check now and report the outcome in a dialog. */
async function checkForUpdatesInteractive(win: BrowserWindow) {
  const s = await checkForUpdates();
  if (s.state === 'ready') {
    const r = await dialog.showMessageBox(win, {
      type: 'info',
      message: `Chita ${s.latestVersion} is ready to install.`,
      detail: 'Restart Chita to finish updating.',
      buttons: ['Restart Now', 'Later'],
      defaultId: 0,
      cancelId: 1,
    });
    if (r.response === 0) installAndRestart();
    return;
  }
  if (s.state === 'available') {
    const r = await dialog.showMessageBox(win, {
      type: 'info',
      message: `Chita ${s.latestVersion} is available (you have ${s.currentVersion}).`,
      detail: s.canInstall
        ? 'Download it now? Chita restarts once the update is ready.'
        : 'Open the release page to download it.',
      buttons: [s.canInstall ? 'Download' : 'Open Release Page', 'Later'],
      defaultId: 0,
      cancelId: 1,
    });
    if (r.response === 0) {
      const after = await downloadUpdate();
      if (after.state === 'ready') installAndRestart();
      else if (after.state === 'error') {
        void dialog.showMessageBox(win, { type: 'error', message: 'Update failed', detail: after.error });
      }
    }
    return;
  }
  if (s.state === 'error') {
    void dialog.showMessageBox(win, { type: 'error', message: 'Could not check for updates', detail: s.error });
    return;
  }
  void dialog.showMessageBox(win, {
    type: 'info',
    message: 'Chita is up to date.',
    detail: `Version ${s.currentVersion}`,
  });
}
