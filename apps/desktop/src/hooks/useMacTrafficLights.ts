// macOS draws the window buttons (traffic lights) over the top-left of our
// title bar (titleBarStyle 'hiddenInset'). They disappear in full screen, so
// the bar only needs to leave room for them in a normal window.

import { useEffect, useState } from 'react';

import { onVoltEvent } from '@/lib/volt-api';

const IS_MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);

/** True while the macOS window buttons sit over the title bar. */
export function useMacTrafficLights(): boolean {
  const [fullScreen, setFullScreen] = useState(false);
  useEffect(() => {
    if (!IS_MAC) return;
    return onVoltEvent((event: unknown) => {
      const e = event as { kind?: string; on?: boolean };
      if (e?.kind === 'window:fullscreen') setFullScreen(Boolean(e.on));
    });
  }, []);
  return IS_MAC && !fullScreen;
}
