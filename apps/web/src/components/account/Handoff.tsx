'use client';

import { useEffect, useRef, useState } from 'react';
import { api, isApiError, safeAccountPath, signInUrl } from '@/lib/account/api';
import { AuthTitle } from './AuthFrame';
import { withBase } from '@/lib/base-path';

/**
 * Desktop -> web sign-in (F8-09): exchanges the one-time token (60 s, single
 * use) for the session cookie, then opens `to`. The token (fragment) is removed from the address bar before the call so it does
 * not stay in history.
 */
export function HandoffExchange({ token, to }: { token: string; to: string | null }) {
  const [failed, setFailed] = useState<'expired' | 'offline' | null>(null);
  const started = useRef(false);
  const target = safeAccountPath(to);

  useEffect(() => {
    if (started.current) return; // StrictMode runs effects twice; the token is single use.
    started.current = true;
    window.history.replaceState(null, '', window.location.pathname);
    api
      .exchangeHandoff(token)
      .then(() => window.location.replace(target))
      .catch((e: unknown) => setFailed(isApiError(e, 'NETWORK') ? 'offline' : 'expired'));
  }, [token, target]);

  if (!failed) {
    return <AuthTitle title="Signing you in…" />;
  }
  return (
    <>
      <div role="alert" className="flex flex-col gap-1.5">
        <h1 className="text-[26px] font-bold tracking-tight">
          {failed === 'offline' ? 'You appear to be offline.' : 'This sign-in link has expired.'}
        </h1>
        <p className="text-[15px] text-text-muted">
          {failed === 'offline' ? 'Check your connection and open the link again.' : 'Sign in with your email and password instead.'}
        </p>
      </div>
      <a href={withBase(signInUrl(target))} className="btn-primary">
        Sign in
      </a>
    </>
  );
}
