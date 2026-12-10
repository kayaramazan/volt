'use client';

import { useEffect, useState } from 'react';
import { AuthFrame, AuthTitle } from '@/components/account/AuthFrame';
import { HandoffExchange } from '@/components/account/Handoff';
import { queryWithoutToken, readHandoffParams } from '@/lib/account/api';
import { withBase } from '@/lib/base-path';

/** /account/handoff/#token=&to= (a `?token=` is cleared and ignored) — the desktop "Manage in browser" link (F8-09). Outside the signed-in shell. */
export default function HandoffPage() {
  const [params, setParams] = useState<{ token: string | null; to: string | null } | null>(null);

  useEffect(() => {
    const clean = queryWithoutToken(window.location.search);
    if (clean !== null) window.history.replaceState(null, '', window.location.pathname + clean + window.location.hash);
    setParams(readHandoffParams(window.location.hash));
  }, []);

  return (
    <AuthFrame>
      {params === null ? (
        <AuthTitle title="Signing you in…" />
      ) : params.token ? (
        <HandoffExchange token={params.token} to={params.to} />
      ) : (
        <>
          <AuthTitle title="This sign-in link has expired." subtitle="Sign in with your email and password instead." />
          <a href={withBase('/signin/')} className="btn-primary">
            Sign in
          </a>
        </>
      )}
    </AuthFrame>
  );
}
