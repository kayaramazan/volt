'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { api, isApiError } from '@/lib/account/api';
import { errorMessage } from '@/lib/account/view';
import { AuthTitle } from './AuthFrame';
import { ErrorText } from './ui';

/** /forgot-password/: always the same answer, whether or not the account exists (F8-ui B2). */
export function ForgotPasswordForm() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.forgotPassword(email.trim());
      setSent(true);
    } catch (err) {
      // Only transport problems are shown; the answer never says whether the account exists.
      if (isApiError(err, 'NETWORK') || isApiError(err, 'RATE_LIMITED')) setError(errorMessage(err));
      else setSent(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <AuthTitle title="Reset your password" subtitle="We'll email you a link to set a new password." />
      {sent ? (
        <p role="status">If an account exists for that address, we&apos;ve sent a reset link.</p>
      ) : (
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="email" className="text-[14px] font-medium">
              Email
            </label>
            <input id="email" type="email" autoComplete="email" required className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <ErrorText>{error}</ErrorText>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? 'Sending…' : 'Send reset link'}
          </button>
        </form>
      )}
      <Link href="/signin/" className="text-[14px] text-text-muted underline hover:text-accent">
        Back to sign in
      </Link>
    </>
  );
}
