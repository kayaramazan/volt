'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { isFramed } from '@/lib/account/api';

/**
 * Clickjacking guard for the account and sign-in pages (F8 review 8b #1):
 * nothing renders, and so no API call runs, until the page knows it is the
 * top window. Inside a frame it stays empty. The host's
 * `frame-ancestors 'none'` / `X-Frame-Options: DENY` headers are the main
 * defence (public/_headers); this covers hosts that drop them.
 */
export function FrameGuard({ children }: { children: ReactNode }) {
  const [top, setTop] = useState(false);
  useEffect(() => setTop(!isFramed(window)), []);
  return top ? <>{children}</> : null;
}
