import Link from 'next/link';
import type { ReactNode } from 'react';
import { guideSections } from '@/lib/guide/content';
import { Footer } from '../Footer';
import { Header } from '../Header';

function SectionList({ current }: { current?: string }) {
  return (
    <>
      {guideSections().map((s) => (
        <div key={s.name} className="flex flex-col gap-0.5">
          <h2 className="pb-1 pt-3 text-[13px] font-normal text-text-muted">{s.name}</h2>
          {s.pages.map((p) => (
            <Link
              key={p.slug}
              href={`/guide/${p.slug}/`}
              aria-current={p.slug === current ? 'page' : undefined}
              className="flex min-h-[44px] items-center rounded-lg border border-transparent px-3.5 text-[15px] text-text-muted hover:text-text aria-[current=page]:border-border aria-[current=page]:bg-bg-elevated aria-[current=page]:font-medium aria-[current=page]:text-text"
            >
              {p.meta.title}
            </Link>
          ))}
        </div>
      ))}
    </>
  );
}

/** Sidebar on wide screens, a disclosure on phones. The two never show together. */
export function GuideShell({ current, aside, children }: { current?: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <>
      <Header current="guide" />
      <div className="container-site flex flex-col gap-6 pb-24 pt-8 lg:flex-row lg:gap-12 lg:pt-14">
        <details className="rounded-xl border border-border bg-bg-elevated px-4 lg:hidden">
          <summary className="flex min-h-[44px] cursor-pointer items-center text-[15px] font-medium">Guide contents</summary>
          <nav aria-label="Guide contents" className="flex flex-col pb-3">
            <SectionList current={current} />
          </nav>
        </details>
        <nav aria-label="Guide" className="hidden w-[240px] shrink-0 flex-col self-start lg:sticky lg:top-6 lg:flex lg:max-h-[calc(100vh-48px)] lg:overflow-y-auto">
          <Link href="/guide/" className="flex min-h-[44px] items-center text-[15px] font-semibold hover:text-accent">
            User guide
          </Link>
          <SectionList current={current} />
        </nav>
        <main id="main" className="min-w-0 max-w-[760px] flex-1">
          {children}
        </main>
        {aside}
      </div>
      <Footer />
    </>
  );
}
