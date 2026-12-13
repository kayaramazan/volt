import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Zap } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';

import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { useIdleCaretBlur } from '@/hooks/useIdleCaretBlur';
import { voltApi } from '@/lib/volt-api';
import { clearSessionExpired, isSessionExpired } from '@/lib/session-expired';
import { forgotError, resetError, resetFormError } from '@/lib/auth-flow';
import { useDeepLinks } from '@/stores/deeplink';

interface Props {
  /** Called when the user chooses "Continue offline" — sets a flag that suppresses re-prompt. */
  onSkip: () => void;
}

type Mode = 'login' | 'register' | 'forgot' | 'forgot-sent' | 'reset';

/**
 * Pre-app gate. Shown when no session is restored AND user hasn't opted out.
 * Offering "Continue offline" is critical to the local-first promise — never
 * block the user from working just because backend is unreachable.
 */
export function AuthScreen({ onSkip }: Props) {
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expired] = useState(isSessionExpired);
  const qc = useQueryClient();
  const pendingInvite = useDeepLinks((d) => d.invite);
  const pendingReset = useDeepLinks((d) => d.reset);
  const pendingItem = useDeepLinks((d) => d.item);
  const [notice, setNotice] = useState<string | null>(null);
  // Google sign-in: offered only when the server has it; `waiting` while the
  // person is in their browser.
  const [googleOn, setGoogleOn] = useState(false);
  const [googleWaiting, setGoogleWaiting] = useState(false);
  useIdleCaretBlur();

  useEffect(() => {
    let alive = true;
    void voltApi
      .authExt({ op: 'providers' })
      .then((r) => alive && setGoogleOn(r.google === true))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  async function handleGoogle() {
    setGoogleWaiting(true);
    setError(null);
    try {
      const result = await voltApi['auth:google']({});
      if (!result.success) {
        setError(result.errorMessage ?? "Google sign-in didn't work. Try again.");
        return;
      }
      clearSessionExpired();
      qc.invalidateQueries({ queryKey: ['auth-status'] });
      qc.invalidateQueries({ queryKey: ['workspaces'] });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setGoogleWaiting(false);
    }
  }

  // volt://reset/<token> arrived: show the reset form (the token stays in main).
  useEffect(() => {
    if (pendingReset) setMode('reset');
  }, [pendingReset]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      const result =
        mode === 'login'
          ? await voltApi['auth:login']({ email, password })
          : await voltApi['auth:register']({ email, name, password });

      if (!result.success) {
        setError(result.errorMessage ?? 'Something went wrong. Please try again.');
        return;
      }
      clearSessionExpired();
      // Refresh auth status — App will re-render
      qc.invalidateQueries({ queryKey: ['auth-status'] });
      qc.invalidateQueries({ queryKey: ['workspaces'] });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  const Header = (
    <div className="mb-8 text-center">
      <Zap className="mx-auto mb-3 h-8 w-8 text-accent" />
      <h1 className="text-xl font-semibold text-text">Chita</h1>
      <p className="mt-1 text-13 text-text-muted">Fast, local-first API client</p>
    </div>
  );

  if (mode === 'forgot' || mode === 'forgot-sent') {
    return (
      <div className="flex h-full items-center justify-center bg-bg p-6">
        <div className="w-full max-w-sm">
          {Header}
          <ForgotPassword
            initialEmail={email}
            sent={mode === 'forgot-sent'}
            onSent={(addr) => {
              setEmail(addr);
              setMode('forgot-sent');
            }}
            onBack={() => setMode('login')}
          />
        </div>
      </div>
    );
  }

  if (mode === 'reset') {
    return (
      <div className="flex h-full items-center justify-center bg-bg p-6">
        <div className="w-full max-w-sm">
          {Header}
          <ResetPassword
            onDone={() => {
              setNotice('Password updated. Sign in with your new password.');
              setPassword('');
              setMode('login');
            }}
            onRequestNew={() => setMode('forgot')}
            onCancel={() => {
              void voltApi.authExt({ op: 'resetDismiss' });
              useDeepLinks.getState().clear('reset');
              setMode('login');
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full items-center justify-center bg-bg p-6">
      <div className="w-full max-w-sm">
        {Header}

        {pendingInvite && (
          <div className="mb-3 rounded-md border border-border bg-bg-elevated px-3 py-2 text-xs text-text-muted">
            You've been invited to a team. Sign in or create an account with the invited email address to join.
          </div>
        )}
        {pendingItem && !pendingInvite && (
          <div role="status" className="mb-3 rounded-md border border-border bg-bg-elevated px-3 py-2 text-xs text-text-muted">
            Sign in to open this link.
          </div>
        )}
        {notice && (
          <div className="mb-3 rounded-md border border-border bg-bg-elevated px-3 py-2 text-xs text-text-muted">
            {notice}
          </div>
        )}

        {googleOn && (
          <div className="mb-4">
            {googleWaiting ? (
              <div role="status" className="rounded-md border border-border bg-bg-elevated px-3 py-2 text-center text-xs text-text-muted">
                Finish signing in with Google in your browser.
                <button
                  type="button"
                  onClick={() => void voltApi['auth:googleCancel']({})}
                  className="ml-2 text-text underline hover:text-accent"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <Button type="button" variant="outline" className="w-full gap-2" disabled={submitting} onClick={() => void handleGoogle()}>
                <GoogleMark />
                Continue with Google
              </Button>
            )}
            <div className="mt-4 flex items-center gap-3 text-xs text-text-muted" role="separator">
              <span className="h-px flex-1 bg-border" />
              or
              <span className="h-px flex-1 bg-border" />
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          {mode === 'register' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-text-muted" htmlFor="name">
                Name
              </label>
              <Input
                id="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                required
                autoComplete="name"
              />
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-text-muted" htmlFor="email">
              Email
            </label>
            <Input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              required
              autoComplete={mode === 'login' ? 'username' : 'email'}
              autoFocus
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-text-muted" htmlFor="password">
              Password
            </label>
            <Input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'register' ? 'At least 8 characters' : ''}
              required
              minLength={mode === 'register' ? 8 : undefined}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            />
            {mode === 'login' && (
              <div className="mt-1 text-right">
                <button
                  type="button"
                  onClick={() => {
                    setNotice(null);
                    setError(null);
                    setMode('forgot');
                  }}
                  className="text-xs text-text-muted hover:text-text"
                >
                  Forgot password?
                </button>
              </div>
            )}
          </div>

          {expired && !error && (
            <div className="rounded-md border border-border bg-bg-elevated px-3 py-2 text-xs text-text-muted">
              Session expired, sign in again.
            </div>
          )}
          {error && (
            <div className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-xs text-error">
              {error}
            </div>
          )}

          <Button type="submit" variant="primary" disabled={submitting || googleWaiting} className="w-full">
            {submitting
              ? mode === 'login'
                ? 'Signing in…'
                : 'Creating account…'
              : mode === 'login'
                ? 'Sign in'
                : 'Create account'}
          </Button>

          <button
            type="button"
            onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login');
              setError(null);
            }}
            className="block w-full text-center text-xs text-text-muted hover:text-text"
          >
            {mode === 'login'
              ? "Don't have an account? Sign up"
              : 'Already have an account? Sign in'}
          </button>
        </form>

        <div className="mt-8 border-t border-border pt-6 text-center">
          <p className="text-xs text-text-muted">
            Just trying things out?
            <br />
            All your data stays on your machine.
          </p>
          <button
            type="button"
            onClick={onSkip}
            className="mt-2 text-xs text-accent hover:underline"
          >
            Continue offline →
          </button>
        </div>
      </div>
    </div>
  );
}

function GoogleMark() {
  return (
    <svg width="14" height="14" viewBox="0 0 18 18" aria-hidden="true">
      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.33-1.58-5.04-3.71H.96v2.33A9 9 0 0 0 9 18z" />
      <path fill="#FBBC05" d="M3.96 10.71a5.4 5.4 0 0 1 0-3.42V4.96H.96a9 9 0 0 0 0 8.08l3-2.33z" />
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.96l3 2.33C4.67 5.16 6.66 3.58 9 3.58z" />
    </svg>
  );
}

function ForgotPassword({
  initialEmail,
  sent,
  onSent,
  onBack,
}: {
  initialEmail: string;
  sent: boolean;
  onSent: (email: string) => void;
  onBack: () => void;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const [, tick] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    if (!email.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await voltApi.authExt({ op: 'forgotPassword', email: email.trim() });
      if (!r.ok) {
        setError(forgotError(r));
        return;
      }
      if (r.mailConfigured === false) {
        setError("Email isn't set up on this server. Contact your administrator.");
        return;
      }
      // One timeout re-enables Resend after a short cooldown; no interval.
      setResendAt(Date.now() + 30_000);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => tick((n) => n + 1), 30_000);
      onSent(email.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <div className="space-y-3">
        <h2 className="text-base font-semibold text-text">Check your inbox</h2>
        <p className="text-xs text-text-muted">
          If an account exists for {email}, a reset link is on its way. It expires in 1 hour.
        </p>
        {error && (
          <div className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-xs text-error">{error}</div>
        )}
        <div className="flex gap-2">
          <Button type="button" variant="primary" onClick={onBack}>
            Back to sign in
          </Button>
          <Button type="button" variant="ghost" disabled={busy || Date.now() < resendAt} onClick={() => void send()}>
            Resend
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={send} className="space-y-3">
      <h2 className="text-base font-semibold text-text">Reset your password</h2>
      <p className="text-xs text-text-muted">Enter your account email and we'll send you a reset link.</p>
      <Input
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="you@example.com"
        required
        autoFocus
        autoComplete="username"
      />
      {error && (
        <div className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-xs text-error">{error}</div>
      )}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={busy || !email.trim()}>
          {busy ? 'Sending…' : 'Send reset link'}
        </Button>
        <Button type="button" variant="ghost" onClick={onBack}>
          Back to sign in
        </Button>
      </div>
    </form>
  );
}

function ResetPassword({
  onDone,
  onRequestNew,
  onCancel,
}: {
  onDone: () => void;
  onRequestNew: () => void;
  onCancel: () => void;
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const local = resetFormError(password, confirm);
    if (local) {
      setError(local);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // The token is held by the main process; only the new password is sent.
      const r = await voltApi.authExt({ op: 'resetPassword', password });
      if (r.ok) {
        useDeepLinks.getState().clear('reset');
        onDone();
        return;
      }
      if (r.code === 'TOKEN_INVALID') {
        setExpired(true);
        void useDeepLinks.getState().refresh();
      }
      setError(resetError(r));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <h2 className="text-base font-semibold text-text">Choose a new password</h2>
      <p className="text-xs text-text-muted">This sets a new password for the account this link was sent to.</p>
      <div>
        <label className="mb-1 block text-xs font-medium text-text-muted" htmlFor="new-password">
          New password
        </label>
        <Input
          id="new-password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="At least 8 characters"
          minLength={8}
          required
          autoFocus
          autoComplete="new-password"
        />
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-text-muted" htmlFor="confirm-password">
          Confirm password
        </label>
        <Input
          id="confirm-password"
          type="password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
          autoComplete="new-password"
        />
      </div>
      {error && (
        <div className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-xs text-error">{error}</div>
      )}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={busy || expired}>
          {busy ? 'Saving…' : 'Set password'}
        </Button>
        {expired ? (
          <Button type="button" variant="ghost" onClick={onRequestNew}>
            Request a new link
          </Button>
        ) : (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
