import Link from 'next/link';
import { ChainDemo } from '@/components/demo/ChainDemo';
import { McpDemo } from '@/components/demo/McpDemo';
import { DownloadButton } from '@/components/DownloadButton';
import { FeatureIcon } from '@/components/FeatureIcon';
import { Footer } from '@/components/Footer';
import { Header } from '@/components/Header';
import { Bolt } from '@/components/Logo';
import {
  chainSection,
  companyPoints,
  features,
  mcpSection,
  pillars,
  pricing,
  proof,
  site,
  teamBlocks,
} from '@/content/site';

const h2 = 'text-[clamp(30px,3.4vw,44px)] font-bold leading-[1.1] tracking-tight';

function Points({ items }: { items: readonly string[] }) {
  return (
    <ul className="flex flex-col gap-2 text-[15px] text-text-soft">
      {items.map((p) => (
        <li key={p} className="flex gap-2.5">
          <span aria-hidden="true" className="mt-[9px] h-1.5 w-1.5 flex-shrink-0 rounded-full bg-accent" />
          {p}
        </li>
      ))}
    </ul>
  );
}

export default function HomePage() {
  return (
    <>
      <Header />
      <main id="main">
        <section className="container-site flex flex-col items-center gap-7 pb-[72px] pt-24 text-center">
          <p className="rounded-full border border-accent-border bg-accent-bg px-3 py-1.5 font-mono text-[13px] text-accent">
            Local-first API client
          </p>
          <h1 className="max-w-[900px] text-[clamp(38px,5.4vw,72px)] font-bold leading-[1.05] tracking-[-0.03em]">
            The API client that stays out of your way.
          </h1>
          <p className="max-w-[660px] text-[clamp(17px,1.6vw,20px)] text-text-muted">
            Chita opens in under a second, works fully offline, and never asks you to sign in. Sync with your team when
            you&apos;re ready.
          </p>
          <div className="mt-2 flex flex-wrap justify-center gap-3">
            <DownloadButton />
            <Link href="/pricing/" className="btn-secondary">
              See pricing
            </Link>
          </div>
          <p className="text-sm text-text-muted">Free for individuals. No account needed. macOS, Windows and Linux.</p>
          <div className="mt-9 w-full">
            <McpDemo startEmpty />
          </div>
        </section>

        <section aria-label="Measured performance" className="border-y border-border bg-bg-subtle">
          <dl className="container-site grid grid-cols-1 gap-8 py-10 text-center sm:grid-cols-3">
            {proof.map((p) => (
              <div key={p.label} className="flex flex-col-reverse">
                <dt className="text-[15px] text-text-muted">{p.label}</dt>
                <dd className="text-[44px] font-bold leading-tight tracking-tight">{p.value}</dd>
              </div>
            ))}
          </dl>
          <p className="px-6 pb-6 text-center text-[13px] text-text-muted">{site.measuredOn}</p>
        </section>

        <section className="container-site grid grid-cols-1 gap-12 py-24 md:grid-cols-3">
          {pillars.map((p) => (
            <div key={p.title} className="flex flex-col gap-3">
              <h2 className="text-[28px] font-bold tracking-tight">{p.title}</h2>
              <p className="text-text-muted">{p.body}</p>
            </div>
          ))}
        </section>

        <section id="mcp" aria-labelledby="mcp-title" className="scroll-mt-6 border-t border-border bg-bg-subtle">
          <div className="container-site flex flex-col gap-12 py-24">
            <div className="grid grid-cols-1 gap-x-16 gap-y-8 lg:grid-cols-[1.2fr_1fr] lg:items-end">
              <div className="flex flex-col gap-3">
                <p className="eyebrow">{mcpSection.eyebrow}</p>
                <h2 id="mcp-title" className={h2}>
                  {mcpSection.title}
                </h2>
                <p className="text-lg text-text-muted">{mcpSection.body}</p>
              </div>
              <div className="flex min-w-0 flex-col gap-5">
                <Points items={mcpSection.points} />
                <p className="text-[15px] text-text-muted">
                  {mcpSection.worksWith}{' '}
                  <Link href="/guide/mcp-and-plugins/" className="link">
                    Setup guide
                  </Link>
                </p>
              </div>
            </div>
          </div>
        </section>

        <section id="chains" aria-labelledby="chains-title" className="scroll-mt-6 border-t border-border">
          <div className="container-site flex flex-col gap-12 py-24">
            <div className="grid grid-cols-1 gap-x-16 gap-y-8 lg:grid-cols-[1.2fr_1fr] lg:items-end">
              <div className="flex flex-col gap-3">
                <p className="eyebrow">{chainSection.eyebrow}</p>
                <h2 id="chains-title" className={h2}>
                  {chainSection.title}
                </h2>
                <p className="text-lg text-text-muted">{chainSection.body}</p>
              </div>
              <div className="flex flex-col gap-4">
                <Points items={chainSection.points} />
                <Link href="/guide/chains/" className="link self-start text-[15px] text-text-muted">
                  How chains work
                </Link>
              </div>
            </div>
            <ChainDemo />
          </div>
        </section>

        <section id="features" className="scroll-mt-6 border-t border-border">
          <div className="container-site flex flex-col gap-12 py-24">
            <div className="flex max-w-[640px] flex-col gap-3">
              <p className="eyebrow">Features</p>
              <h2 className={h2}>Everything you send requests with. Nothing in the way.</h2>
            </div>
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {features.map((f) => (
                <li key={f.title} className="card flex flex-col gap-2.5 p-6">
                  <FeatureIcon name={f.icon} />
                  <h3 className="text-[17px] font-semibold">{f.title}</h3>
                  <p className="text-[15px] text-text-muted">{f.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="container-site pb-24">
          <div className="flex flex-wrap items-center gap-x-12 gap-y-6 rounded-2xl border border-accent-border bg-accent-bg p-10">
            <div className="flex min-w-[280px] flex-1 flex-col gap-2.5">
              <h2 className="text-[28px] font-bold tracking-tight">Bring everything with you.</h2>
              <p className="text-text-soft">
                Import Postman and Insomnia collections, OpenAPI specs, HAR files, or paste a cURL command. Your
                folders, variables and auth come across intact.
              </p>
            </div>
            <Link href="/download/" className="btn-primary">
              Download and import
            </Link>
          </div>
        </section>

        <section id="teams" className="scroll-mt-6 border-t border-border bg-bg-subtle">
          <div className="container-site flex flex-col gap-12 py-24">
            <div className="flex max-w-[700px] flex-col gap-3">
              <p className="eyebrow">Teams</p>
              <h2 className={h2}>Built for teams that ship APIs together.</h2>
              <p className="text-lg text-text-muted">
                Invite your team and work in the same collections, environments, chains and mocks, with the history,
                review and control a shared workspace needs.
              </p>
            </div>
            <ol className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {teamBlocks.map((b, i) => (
                <li key={b.title} className="card flex flex-col gap-2.5 p-7">
                  <span aria-hidden="true" className="font-mono text-[13px] text-text-muted">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <h3 className="text-[19px] font-semibold">{b.title}</h3>
                  <p className="text-[15px] text-text-muted">{b.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="companies" className="scroll-mt-6 border-t border-border">
          <div className="container-site flex flex-wrap gap-x-[72px] gap-y-12 py-24">
            <div className="flex min-w-[300px] flex-1 flex-col items-start gap-4">
              <p className="eyebrow">Companies</p>
              <h2 className={h2}>One account for the whole company.</h2>
              <p className="text-lg text-text-muted">
                Create a company, add your teams, and manage everyone from one place.
              </p>
              <Link href="/pricing/" className="btn-secondary mt-2">
                See Business pricing
              </Link>
            </div>
            <ul className="grid min-w-[300px] flex-[1.4] grid-cols-1 gap-x-10 gap-y-8 sm:grid-cols-2">
              {companyPoints.map((c) => (
                <li key={c.title} className="flex flex-col gap-1.5 border-t border-border pt-4">
                  <h3 className="text-[17px] font-semibold">{c.title}</h3>
                  <p className="text-[15px] text-text-muted">{c.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="border-t border-border bg-bg-subtle">
          <div className="container-site flex flex-wrap items-center gap-x-12 gap-y-6 py-20">
            <div className="flex min-w-[280px] flex-1 flex-col gap-2.5">
              <h2 className="text-[32px] font-bold leading-[1.15] tracking-tight">
                Free for individuals. Simple per-seat pricing for companies.
              </h2>
              <p className="text-text-muted">
                Start with a {pricing.trialDays}-day trial of any paid plan. Monthly or yearly.
              </p>
            </div>
            <Link href="/pricing/" className="btn-secondary">
              See pricing
            </Link>
          </div>
        </section>

        <section className="border-t border-border">
          <div className="container-site flex flex-col items-center gap-6 py-28 text-center">
            <Bolt size={40} />
            <h2 className="max-w-[760px] text-[clamp(32px,4vw,52px)] font-bold leading-[1.08] tracking-[-0.03em]">
              Send your first request in under a minute.
            </h2>
            <Link href="/download/" className="btn-primary px-7">
              Download Chita
            </Link>
            <p className="text-sm text-text-muted">macOS, Windows and Linux.</p>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
