'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { PLAN_TRIAL_DAYS } from '@volt/shared/plans';
import { useAccount } from '@/components/account/AccountShell';
import { Card, ErrorText, PageHeader } from '@/components/account/ui';
import { api, safeAccountPath } from '@/lib/account/api';
import { errorMessage } from '@/lib/account/view';

/** /account/new-company/ (F8-ui B2). A user already in a company goes to Overview. */
export default function NewCompanyPage() {
  const { account, reload, notify } = useAccount();
  const router = useRouter();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // `?next=/account/...` (Business trial path from pricing): where to go once the company exists.
  const [next, setNext] = useState('/account/');
  useEffect(() => setNext(safeAccountPath(new URLSearchParams(window.location.search).get('next'))), []);

  useEffect(() => {
    if (account.company) router.replace(account.company.role === 'MEMBER' ? '/account/' : next);
  }, [account.company, router, next]);

  if (account.company) return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const org = await api.createCompany(name.trim());
      await reload();
      notify(`${org.name} is ready. Your Business trial has started.`, true);
      router.replace(next);
    } catch (err) {
      setError(errorMessage(err, 'createCompany'));
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Create a company" subtitle="Teams, shared workspaces and one bill for everyone." />
      <Card className="max-w-[520px]">
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="company-name" className="text-[14px] font-medium">
              Company name
            </label>
            <input
              id="company-name"
              required
              maxLength={120}
              autoComplete="organization"
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={!!error || undefined}
              aria-describedby={error ? 'company-hint company-error' : 'company-hint'}
            />
            <p id="company-hint" className="text-[13px] text-text-muted">
              Your {PLAN_TRIAL_DAYS}-day Business trial starts now. No card needed.
            </p>
          </div>
          <ErrorText id="company-error">{error}</ErrorText>
          <button type="submit" className="btn-account self-start" disabled={busy || !name.trim()}>
            {busy ? 'Creating…' : 'Create company'}
          </button>
        </form>
      </Card>
    </>
  );
}
