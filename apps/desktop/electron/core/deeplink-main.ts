// Wires the deep-link router to Electron (window focus, backend, widget bridge).
// Kept apart from deeplink.ts so the router stays unit-testable.

import { BrowserWindow } from 'electron';
import { createDeepLinkRouter, shouldFocusFor } from './deeplink';
import { handleVoltUrl, whenRendererReady } from './widget/bridge';
import { getApiBase } from './auth/manager';

export const deepLinks = createDeepLinkRouter({
  handleWidgetUrl: handleVoltUrl,
  notify(event) {
    void whenRendererReady().then((wc) => {
      const win = BrowserWindow.fromWebContents(wc);
      if (win && shouldFocusFor(event)) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
      }
      wc.send('volt:event', event);
    });
  },
  async verifyEmail(token) {
    const res = await fetch(`${getApiBase()}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    return res.ok;
  },
});

/** Unauthenticated JSON call to the backend. */
export function publicFetch(path: string, init: RequestInit): Promise<Response> {
  return fetch(`${getApiBase()}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  });
}
