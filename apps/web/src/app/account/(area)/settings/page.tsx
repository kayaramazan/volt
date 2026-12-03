'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useAccount } from '@/components/account/AccountShell';
import { ConfirmDialog } from '@/components/account/Dialog';
import { Denied, ErrorText, LoadError, Loading, PageHeader } from '@/components/account/ui';
import { api, isApiError } from '@/lib/account/api';
import type { AuditEntry, CompanyRef, MemberRow } from '@/lib/account/types';
import { useLoad, usePaged } from '@/lib/account/useLoad';
import { AUDIT_TYPES, auditText, auditType, errorMessage, formatDateTime, permissions, type AuditType } from '@/lib/account/view';
import { subscriptionBlocksDelete } from '@/lib/account/billing';

export default function SettingsPage() {
  const { account } = useAccount();
  const company = account.company;
  if (!company || !permissions(company.role).auditLog) return <Denied />;
  return <Settings company={company} />;
}

function Settings({ company }: { company: CompanyRef }) {
  const perms = permissions(company.role);
  const { account, reload, notify } = useAccount();
  const router = useRouter();
  const overview = useLoad(perms.deleteCompany ? () => api.overview(company.id) : null, company.id);
  const [name, setName] = useState(company.name);
  const [saving, setSaving] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'transfer' | 'leave' | 'delete' | null>(null);
  // A company change adds an audit row: the log (if loaded) re-reads its first page.
  const [auditVersion, setAuditVersion] = useState(0);

  useEffect(() => setName(company.name), [company.name]);

  async function rename(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setNameError(null);
    try {
      await api.renameCompany(company.id, name.trim());
      await reload();
      setAuditVersion((v) => v + 1);
      notify('Company name saved.');
    } catch (err) {
      setNameError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const blocked = overview.data?.billing ? subscriptionBlocksDelete(overview.data.billing) : false;

  return (
    <>
      <PageHeader title="Settings" subtitle={perms.renameCompany ? 'Company profile and the audit log.' : 'The company audit log.'} />

      {perms.renameCompany && (
        <section aria-labelledby="company-h" className="flex flex-col gap-4 rounded-xl border border-border bg-bg-elevated p-6">
          <h2 id="company-h" className="text-lg font-semibold">
            Company
          </h2>
          <form onSubmit={rename} className="flex flex-col gap-4">
            <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr))]">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="company-name" className="text-[14px] font-medium">
                  Company name
                </label>
                <input
                  id="company-name"
                  required
                  maxLength={120}
                  className="input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  aria-invalid={!!nameError || undefined}
                  aria-describedby={nameError ? 'company-name-error' : undefined}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="company-owner" className="text-[14px] font-medium">
                  Owner
                </label>
                <input id="company-owner" readOnly className="input text-text-muted" value={account.user.name} />
              </div>
            </div>
            <ErrorText id="company-name-error">{nameError}</ErrorText>
            <div className="flex flex-wrap gap-3">
              <button type="submit" className="btn-account" disabled={saving || !name.trim() || name.trim() === company.name}>
                {saving ? 'Saving…' : 'Save'}
              </button>
              <button type="button" className="btn-ghost" onClick={() => setDialog('transfer')}>
                Transfer ownership
              </button>
            </div>
          </form>
        </section>
      )}

      <AuditLog company={company} version={auditVersion} />

      <section aria-labelledby="leave-h" className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border p-6">
        <div className="flex-[1_1_320px]">
          <h2 id="leave-h" className="text-lg font-semibold">
            Leave company
          </h2>
          <p id="leave-note" className="text-text-muted">
            {perms.leave
              ? 'You lose access to its teams. Your personal workspaces are not affected.'
              : 'The owner cannot leave. Transfer ownership to an admin first.'}
          </p>
        </div>
        <button type="button" className="btn-danger" disabled={!perms.leave} aria-describedby="leave-note" onClick={() => setDialog('leave')}>
          Leave company
        </button>
      </section>

      {perms.deleteCompany && (
        <section aria-labelledby="delete-h" className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-error-border p-6">
          <div className="flex-[1_1_320px]">
            <h2 id="delete-h" className="text-lg font-semibold">
              Delete company
            </h2>
            <p className="text-text-muted">
              Removes the company, its teams and their synced workspaces from our servers after 30 days. Copies on members&apos; devices stay
              where they are.
            </p>
            {blocked && (
              <p id="delete-blocked" className="text-[14px] text-warning">
                Cancel the subscription first.
              </p>
            )}
          </div>
          <button
            type="button"
            className="btn-danger"
            disabled={blocked}
            aria-describedby={blocked ? 'delete-blocked' : undefined}
            onClick={() => setDialog('delete')}
          >
            Delete company
          </button>
        </section>
      )}

      {dialog === 'transfer' && (
        <TransferDialog
          company={company}
          onClose={() => setDialog(null)}
          onDone={async (who) => {
            await reload();
            notify(`${who} now owns ${company.name}. You are an admin.`);
          }}
        />
      )}
      {dialog === 'leave' && (
        <ConfirmDialog
          title={`Leave ${company.name}?`}
          body="You lose access to its teams. Your personal workspaces are not affected."
          confirmLabel="Leave company"
          destructive
          errorContext="leave"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await api.leaveCompany(company.id);
            await reload();
            notify(`You left ${company.name}.`, true);
            router.replace('/account/');
          }}
        />
      )}
      {dialog === 'delete' && <DeleteCompanyDialog company={company} onClose={() => setDialog(null)} />}
    </>
  );
}

function DeleteCompanyDialog({ company, onClose }: { company: CompanyRef; onClose: () => void }) {
  const { reload, notify } = useAccount();
  const router = useRouter();
  const [typed, setTyped] = useState('');
  return (
    <ConfirmDialog
      title={`Delete ${company.name}?`}
      body="This removes the company, its teams and their synced workspaces from our servers after 30 days. Copies on members' devices stay where they are."
      confirmLabel="Delete company"
      destructive
      errorContext="deleteCompany"
      confirmDisabled={typed !== company.name}
      onClose={onClose}
      onConfirm={async () => {
        await api.deleteCompany(company.id);
        await reload();
        notify(`${company.name} was deleted.`, true);
        router.replace('/account/');
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor="confirm-company" className="text-[14px] font-medium">
          Type {company.name} to confirm
        </label>
        <input id="confirm-company" autoComplete="off" className="input" value={typed} onChange={(e) => setTyped(e.target.value)} />
      </div>
    </ConfirmDialog>
  );
}

function TransferDialog({ company, onClose, onDone }: { company: CompanyRef; onClose: () => void; onDone: (who: string) => Promise<void> }) {
  const people = usePaged<MemberRow>(
    (cursor) => api.members(company.id, cursor).then((r) => ({ items: r.members, nextCursor: r.nextCursor })),
    company.id,
  );
  const admins = (people.items ?? []).filter((m) => m.role === 'ADMIN');
  const [target, setTarget] = useState('');
  const who = admins.find((a) => a.userId === target);

  return (
    <ConfirmDialog
      title={who ? `Transfer ownership to ${who.name}?` : 'Transfer ownership'}
      body={
        who
          ? `${who.name} becomes the owner and can manage billing. You become an admin.`
          : 'Ownership can only go to a company admin. The new owner manages billing; you become an admin.'
      }
      confirmLabel="Transfer ownership"
      errorContext="transfer"
      confirmDisabled={!who}
      onClose={onClose}
      onConfirm={async () => {
        if (!who) return;
        await api.transferOwnership(company.id, who.userId);
        await onDone(who.name);
      }}
    >
      {people.error && !people.items ? (
        <ErrorText>{people.error}</ErrorText>
      ) : !people.items ? (
        <Loading />
      ) : (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="transfer-to" className="text-[14px] font-medium">
            New owner
          </label>
          <select id="transfer-to" className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Choose an admin</option>
            {admins.map((a) => (
              <option key={a.userId} value={a.userId}>
                {a.name} ({a.email})
              </option>
            ))}
          </select>
          {admins.length === 0 && !people.nextCursor && (
            <p className="text-[13px] text-text-muted">There are no admins yet. Make someone an admin in Members first.</p>
          )}
          {people.nextCursor && (
            <button type="button" className="btn-ghost self-start" disabled={people.loadingMore} onClick={() => void people.loadMore()}>
              Load more people
            </button>
          )}
        </div>
      )}
    </ConfirmDialog>
  );
}

/** Loads when scrolled into view (or opened via #audit); 50 per page; the type filter works on loaded rows. */
function AuditLog({ company, version }: { company: CompanyRef; version: number }) {
  const ref = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  const [filter, setFilter] = useState<AuditType | 'all'>('all');
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.location.hash === '#audit' || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      if (window.location.hash === '#audit') el.scrollIntoView();
      return;
    }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setVisible(true);
        io.disconnect();
      }
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const log = usePaged<AuditEntry>(
    (cursor) =>
      api.auditLog(company.id, cursor).then(
        (r) => ({ items: r.entries, nextCursor: r.nextCursor }),
        (e: unknown) => {
          if (isApiError(e, 'PLAN_FEATURE_UNAVAILABLE')) {
            setUnavailable(true);
            return { items: [], nextCursor: null };
          }
          throw e;
        },
      ),
    `${company.id}:${version}`,
    visible,
  );

  const rows = useMemo(
    () => (log.items ?? []).filter((e) => filter === 'all' || auditType(e.action) === filter),
    [log.items, filter],
  );

  return (
    <section ref={ref} id="audit" aria-labelledby="audit-h" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="audit-h" className="text-lg font-semibold">
          Audit log
        </h2>
        {!unavailable && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="audit-filter" className="text-[14px] font-medium">
              Filter by event type
            </label>
            <select id="audit-filter" className="input" value={filter} onChange={(e) => setFilter(e.target.value as AuditType | 'all')}>
              <option value="all">All events</option>
              {AUDIT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {unavailable ? (
        <p className="text-text-muted">The audit log is part of Business.</p>
      ) : log.error && !log.items ? (
        <LoadError message={log.error} onRetry={() => void log.reload()} />
      ) : !log.items ? (
        <Loading />
      ) : log.items.length === 0 ? (
        <p className="text-text-muted">No events yet.</p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-border bg-bg-elevated">
            <table className="stack-table w-full border-collapse text-left sm:min-w-[640px]">
              <caption className="sr-only">Company audit log</caption>
              <thead>
                <tr className="text-[13px] text-text-muted">
                  <th scope="col" className="px-5 py-3 font-medium">
                    When
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    Who
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    Event
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    Type
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id} className="border-t border-border">
                    <td data-label="When" className="whitespace-nowrap px-5 py-3 text-text-muted">
                      {formatDateTime(e.createdAt)}
                    </td>
                    <th scope="row" data-label="Who" className="px-5 py-3 text-left font-normal">
                      {e.actor?.name ?? 'System'}
                    </th>
                    <td data-label="Event" className="px-5 py-3">
                      {auditText(e.action, e.metadata)}
                    </td>
                    <td data-label="Type" className="px-5 py-3 text-text-muted">
                      {auditType(e.action)}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-5 py-4 text-text-muted">
                      No loaded event of this type.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {log.nextCursor && (
            <button type="button" className="btn-ghost self-start" disabled={log.loadingMore} onClick={() => void log.loadMore()}>
              {log.loadingMore ? 'Loading…' : 'Load more'}
            </button>
          )}
          {log.error && <ErrorText>{log.error}</ErrorText>}
        </>
      )}
    </section>
  );
}
