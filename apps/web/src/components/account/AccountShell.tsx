'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, isApiError } from '@/lib/account/api';
import type { MeAccount } from '@/lib/account/types';
import { bannerFor, canOpen, errorMessage, navFor, pageFromPath, planName, roleName } from '@/lib/account/view';
import { Bolt } from '../Logo';
import { Denied, LoadError, Loading } from './ui';
import { withBase } from '@/lib/base-path';

interface AccountContextValue {
  account: MeAccount;
  /** Re-reads GET /me/account (after create, leave, transfer, delete). */
  reload: () => Promise<MeAccount | null>;
  /** Bottom status message (role=status); stays until replaced or dismissed. No timer.
   *  `carry`: keep it across the next route change (leave, delete, create → redirect). */
  notify: (message: string, carry?: boolean) => void;
}

const AccountContext = createContext<AccountContextValue | null>(null);

export function useAccount(): AccountContextValue {
  const ctx = useContext(AccountContext);
  if (!ctx) throw new Error('useAccount outside AccountShell');
  return ctx;
}

/**
 * Signed-in frame of /account/*: one GET /me/account when the area opens
 * (kept while moving between account pages), the company nav for the
 * caller's role, the grace/read-only banner and sign-out. Pages fetch their
 * own data when opened. No timers, no polling.
 */
export function AccountShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '/account/';
  const [account, setAccount] = useState<MeAccount | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const firstPath = useRef(pathname);
  const carried = useRef<string | null>(null);
  const notify = useCallback((message: string, carry = false) => {
    carried.current = carry ? message : null;
    setToast(message);
  }, []);

  const reload = useCallback(async () => {
    setError(null);
    try {
      const a = await api.account();
      setAccount(a);
      return a;
    } catch (e) {
      // 401 already sent the browser to /signin/.
      if (!isApiError(e, 'UNAUTHORIZED')) setError(errorMessage(e));
      return null;
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // After a route change, focus goes to the page h1 (F8-ui B5); the old page's toast goes unless carried.
  useEffect(() => {
    if (pathname === firstPath.current) return;
    firstPath.current = '';
    setToast(carried.current);
    carried.current = null;
    document.querySelector<HTMLElement>('main h1')?.focus();
  }, [pathname]);

  async function signOut() {
    setSignOutError(null);
    try {
      await api.logout();
    } catch (e) {
      // Offline or server error: the session may still be live, and /signin/
      // would send the user straight back in. Stay and say so. A 401 means
      // the session is already gone, so continue to sign-in.
      if (!isApiError(e) || e.status !== 401) {
        setSignOutError(isApiError(e, 'NETWORK') ? "Couldn't sign out. Check your connection." : "Couldn't sign out. Try again.");
        return;
      }
    }
    window.location.assign(withBase('/signin/'));
  }

  if (!account) {
    return (
      <div className="flex min-h-screen flex-col">
        <div className="px-6 py-5">
          <Link href="/" className="inline-flex min-h-[44px] items-center gap-2 text-[19px] font-bold" aria-label="Chita home">
            <Bolt size={20} />
            <span>Chita</span>
          </Link>
        </div>
        <main id="main" className="flex-1 px-6 py-10 md:px-10">
          {error ? <LoadError message={error} onRetry={() => void reload()} /> : <Loading />}
        </main>
      </div>
    );
  }

  const role = account.company?.role ?? null;
  const nav = navFor(role);
  const page = pageFromPath(pathname);
  const allowed = page === null || canOpen(page, role);
  const banner = bannerFor(account);
  const planOf = account.company ?? account.personal;

  return (
    <AccountContext.Provider value={{ account, reload, notify }}>
      <div className="flex min-h-screen flex-col md:flex-row">
        <aside className="flex flex-col gap-4 border-b border-border bg-bg-subtle px-3.5 py-4 md:sticky md:top-0 md:h-screen md:w-[240px] md:shrink-0 md:gap-5 md:border-b-0 md:border-r md:py-5">
          <Link href="/" className="flex min-h-[44px] items-center gap-2 px-2.5 text-[19px] font-bold hover:text-accent" aria-label="Chita home">
            <Bolt size={20} />
            <span>Chita</span>
          </Link>
          <div className="flex flex-col rounded-[10px] border border-border bg-bg-elevated px-3 py-2.5">
            <span className="font-semibold">{account.company?.name ?? 'Personal account'}</span>
            <span className="text-[13px] text-text-muted">{planName(planOf.plan)}</span>
          </div>
          <nav aria-label="Account" className="flex flex-wrap gap-0.5 md:flex-col md:flex-nowrap">
            {nav.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                aria-current={page === item.page ? 'page' : undefined}
                className="flex min-h-[44px] shrink-0 items-center rounded-lg px-3 text-text-muted hover:text-text aria-[current=page]:bg-border aria-[current=page]:font-medium aria-[current=page]:text-text"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="hidden flex-grow md:block" />
          <div className="flex flex-wrap items-center justify-between gap-x-4 border-t border-border px-2.5 pt-3.5 md:flex-col md:items-start md:gap-0.5">
            <div className="flex flex-col">
              <span className="font-medium">{account.user.name}</span>
              <span className="text-[13px] text-text-muted">{role ? roleName(role) : account.user.email}</span>
            </div>
            <button type="button" onClick={() => void signOut()} className="flex min-h-[44px] items-center text-[14px] text-text-muted hover:text-text">
              Sign out
            </button>
            {signOutError && (
              <p role="alert" className="w-full text-[13px] text-error-soft">
                {signOutError}
              </p>
            )}
          </div>
        </aside>

        <main id="main" className="flex min-w-0 flex-1 flex-col gap-7 px-4 pb-16 pt-8 sm:px-6 md:px-10 md:pt-10">
          {banner && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-warning-border bg-warning-bg p-4">
              <p className="flex-1 basis-[280px]">
                {banner.text}
                {banner.note && <span className="text-text-muted"> {banner.note}</span>}
              </p>
              {banner.action && (
                <Link href="/account/billing/" className="btn-ghost">
                  {banner.action === 'update-payment'
                    ? 'Update payment method'
                    : banner.action === 'renew'
                      ? 'Renew plan'
                      : 'Choose a plan'}
                </Link>
              )}
            </div>
          )}
          {allowed ? children : <Denied />}
          <div role="status" className="sticky bottom-4 mt-auto self-start">
            {toast && (
              <div className="flex items-center gap-4 rounded-xl border border-border bg-bg-elevated px-4 py-1 shadow-lg">
                <span>{toast}</span>
                <button type="button" className="min-h-[44px] text-[14px] text-text-muted hover:text-text" onClick={() => setToast(null)}>
                  Dismiss
                </button>
              </div>
            )}
          </div>
        </main>
      </div>
    </AccountContext.Provider>
  );
}
