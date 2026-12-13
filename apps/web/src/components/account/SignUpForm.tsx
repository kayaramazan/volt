'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { api, isApiError, signedInSignUpTarget, signInHrefFrom, signUpTarget } from '@/lib/account/api';
import { errorMessage } from '@/lib/account/view';
import { AuthTitle } from './AuthFrame';
import { GoogleButton } from './GoogleButton';
import { ErrorText } from './ui';

/** /signup/ (F8-ui B2): creates the account, then signs in with the web cookie. */
export function SignUpForm() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; field: 'email' | 'password' | null } | null>(null);
  // Where a new account goes, for the Google button (read on the client only).
  const [target, setTarget] = useState<string | null>(null);
  useEffect(() => setTarget(signUpTarget(window.location.search)), []);

  // Already signed in (e.g. a pricing trial button): go where this sign-up would lead.
  useEffect(() => {
    api
      .account({ redirectOn401: false })
      .then((a) => window.location.replace(signedInSignUpTarget(window.location.search, a.company)))
      .catch(() => undefined);
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password.length < 8) {
      setError({ text: 'Use at least 8 characters.', field: 'password' });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.register(name.trim(), email.trim(), password);
      await api.login(email.trim(), password);
      window.location.assign(signUpTarget(window.location.search));
    } catch (err) {
      setError({ text: errorMessage(err, 'signup'), field: isApiError(err, 'EMAIL_TAKEN') ? 'email' : null });
      setBusy(false);
    }
  }

  return (
    <>
      <AuthTitle title="Create your Chita account" subtitle="For sync, teams and billing." />
      <GoogleButton next={target} />
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="name" className="text-[14px] font-medium">
            Name
          </label>
          <input id="name" autoComplete="name" required maxLength={120} className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="email" className="text-[14px] font-medium">
            Email
          </label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            required
            className="input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={error?.field === 'email' || undefined}
            aria-describedby={error?.field === 'email' ? 'signup-error' : undefined}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="password" className="text-[14px] font-medium">
            Password
          </label>
          <input
            id="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            className="input"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={error?.field === 'password' || undefined}
            aria-describedby={error?.field === 'password' ? 'password-hint signup-error' : 'password-hint'}
          />
          <p id="password-hint" className="text-[13px] text-text-muted">
            At least 8 characters.
          </p>
        </div>
        <ErrorText id="signup-error">
          {error?.text}
          {error?.field === 'email' && (
            <>
              {' '}
              <Link href={signInHrefFrom(window.location.search)} className="link text-text">
                Sign in
              </Link>
            </>
          )}
        </ErrorText>
        <button type="submit" className="btn-primary mt-1" disabled={busy}>
          {busy ? 'Creating account…' : 'Create account'}
        </button>
      </form>
    </>
  );
}

/** "Already have an account? Sign in", keeping an allowed `next`. */
export function SignUpBelow() {
  const [href, setHref] = useState('/signin/');
  useEffect(() => setHref(signInHrefFrom(window.location.search)), []);
  return (
    <div className="text-[15px] text-text-muted">
      Already have an account?{' '}
      <Link href={href} className="text-text underline hover:text-accent">
        Sign in
      </Link>
    </div>
  );
}
