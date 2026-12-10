// A small diagnostics log: <userData>/logs/chita.log.
//
// The window going black (the renderer's page gone, only the window background
// left) left no trace before. This records what can cause it: renderer errors
// (uncaught exceptions and React render errors reach the console), renderer
// crashes, hangs, and GPU/utility process deaths. One rotated backup, 512 KB
// each, so it stays cheap.

import fs from 'node:fs';
import path from 'node:path';
import { app, type BrowserWindow } from 'electron';

const MAX_BYTES = 512 * 1024;
let file: string | null = null;

export function logFilePath(): string {
  return (file ??= path.join(app.getPath('userData'), 'logs', 'chita.log'));
}

export function writeLog(kind: string, message: string): void {
  try {
    const f = logFilePath();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    try {
      if (fs.statSync(f).size > MAX_BYTES) fs.renameSync(f, `${f}.1`);
    } catch {
      // no file yet
    }
    fs.appendFileSync(f, `${new Date().toISOString()} [${kind}] ${message.slice(0, 4000)}\n`);
  } catch {
    // Logging must never take the app down.
  }
}

/** Reload after a renderer crash, but give up after a few in a short time. */
const RELOAD_WINDOW_MS = 60_000;
const MAX_RELOADS = 3;

export function watchWindow(win: BrowserWindow): void {
  const wc = win.webContents;
  const reloads: number[] = [];
  wc.on('console-message', (_e, level, message, line, source) => {
    if (level >= 3) writeLog('renderer-error', `${message} (${source}:${line})`);
  });
  wc.on('render-process-gone', (_e, d) => {
    writeLog('renderer-gone', `reason=${d.reason} exitCode=${d.exitCode}`);
    if (d.reason === 'clean-exit' || win.isDestroyed()) return;
    const now = Date.now();
    while (reloads.length && now - reloads[0]! > RELOAD_WINDOW_MS) reloads.shift();
    if (reloads.length >= MAX_RELOADS) {
      writeLog('renderer-gone', 'not reloading: crashed too often');
      return;
    }
    reloads.push(now);
    wc.reload();
  });
  wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (isMainFrame) writeLog('load-failed', `${code} ${desc} ${url}`);
  });
  win.on('unresponsive', () => writeLog('hang', 'window unresponsive'));
  win.on('responsive', () => writeLog('hang', 'window responsive again'));
}

export function watchChildProcesses(): void {
  app.on('child-process-gone', (_e, d) => {
    writeLog('child-gone', `type=${d.type} reason=${d.reason} exitCode=${d.exitCode}${d.name ? ` name=${d.name}` : ''}`);
  });
}
