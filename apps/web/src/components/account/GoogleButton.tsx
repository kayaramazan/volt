'use client';

import { useEffect, useState } from 'react';
import { API_BASE, api, googleStartUrl } from '@/lib/account/api';

/**
 * "Continue with Google" above a sign-in or sign-up form, with the divider
 * under it. Renders nothing until the server says Google sign-in is on, so
 * a server without it never shows a dead button. `next` is where the account
 * area opens afterwards.
 */
export function GoogleButton({ next }: { next?: string | null }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    api
      .providers()
      .then((p) => setOn(p.google === true))
      .catch(() => undefined);
  }, []);
  if (!on) return null;
  return (
    <>
      <a href={googleStartUrl(API_BASE, next)} className="btn-ghost w-full gap-2.5">
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z" />
          <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.33-1.58-5.04-3.71H.96v2.33A9 9 0 0 0 9 18z" />
          <path fill="#FBBC05" d="M3.96 10.71a5.4 5.4 0 0 1 0-3.42V4.96H.96a9 9 0 0 0 0 8.08l3-2.33z" />
          <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.96l3 2.33C4.67 5.16 6.66 3.58 9 3.58z" />
        </svg>
        Continue with Google
      </a>
      <div className="flex items-center gap-3 text-[13px] text-text-muted" role="separator">
        <span className="h-px flex-grow bg-border" />
        or
        <span className="h-px flex-grow bg-border" />
      </div>
    </>
  );
}
