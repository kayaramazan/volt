'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { api, googleErrorText, queryWithoutToken, readHandoffParams, safeAccountPath } from '@/lib/account/api';
import { errorMessage } from '@/lib/account/view';
import { AuthTitle } from './AuthFrame';
import { GoogleButton } from './GoogleButton';
import { HandoffExchange } from './Handoff';
import { ErrorText } from './ui';

function readQuery(): { next: string; token: string | null; to: string | null; google: string | null } {
  const p = new URLSearchParams(window.location.search);
  // `?google=<reason>`: Google sign-in came back without a session. Shown once.
  const google = googleErrorText(p.get('google'));
  if (p.has('google')) {
    p.delete('google');
    const rest = p.toString();
    window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : '') + window.location.hash);
  }
  const clean = queryWithoutToken(window.location.search);
  if (clean !== null) window.history.replaceState(null, '', window.location.pathname + clean + window.location.hash);
  const h = readHandoffParams(window.location.hash);
  return { next: safeAccountPath(p.get('next')), token: h.token, to: h.to, google };
}

/**
 * /signin/: email + password (web login sets the HttpOnly cookie). A
 * `#token=` from the desktop link is exchanged instead. An existing session
 * goes straight to the account. "Continue with Google" shows when the server
 * offers it. No company SSO (phase 7).
 */
export function SignInForm() {
  const [query, setQuery] = useState<ReturnType<typeof readQuery> | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = readQuery();
    setQuery(q);
    if (q.google) setError(q.google);
    if (q.token) return;
    // Already signed in: go on. A 401 here just means "show the form".
    api
      .account({ redirectOn401: false })
      .then(() => window.location.replace(q.next))
      .catch(() => undefined);
  }, []);

  if (query?.token) return <HandoffExchange token={query.token} to={query.to ?? query.next} />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login(email.trim(), password);
      window.location.assign(query?.next ?? '/account/');
    } catch (err) {
      setError(errorMessage(err, 'signin'));
      setBusy(false);
    }
  }

  const invalid = error === 'Incorrect email or password.';
  return (
    <>
      <AuthTitle title="Sign in to Chita" subtitle="Manage your account, company and billing." />
      <GoogleButton next={query?.next} />
      <form className="flex flex-col gap-4" onSubmit={submit} noValidate={false}>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="email" className="text-[14px] font-medium">
            Email
          </label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            required
            placeholder="you@company.com"
            className="input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={invalid || undefined}
            aria-describedby={error ? 'signin-error' : undefined}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between">
            <label htmlFor="password" className="text-[14px] font-medium">
              Password
            </label>
            <Link href="/forgot-password/" className="text-[14px] text-text-muted underline hover:text-accent">
              Forgot password?
            </Link>
          </div>
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            className="input"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={invalid || undefined}
            aria-describedby={error ? 'signin-error' : undefined}
          />
        </div>
        <ErrorText id="signin-error">{error}</ErrorText>
        <button type="submit" className="btn-primary mt-1" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </>
  );
}

export function SignInBelow() {
  return (
    <>
      <div className="text-[15px] text-text-muted">
        New to Chita?{' '}
        <Link href="/signup/" className="text-text underline hover:text-accent">
          Create an account
        </Link>
      </div>
      <div className="max-w-[400px] text-center text-[13px] text-text-muted">
        You don&apos;t need an account to use the app. Accounts are for sync, teams and billing.
      </div>
    </>
  );
}
