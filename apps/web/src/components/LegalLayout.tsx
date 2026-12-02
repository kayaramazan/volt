import Link from 'next/link';
import type { ReactNode } from 'react';
import { Footer } from './Footer';
import { Header } from './Header';

const pages = [
  { id: 'privacy', href: '/privacy/', label: 'Privacy policy' },
  { id: 'terms', href: '/terms/', label: 'Terms of service' },
] as const;

export function LegalLayout({
  current,
  title,
  updated,
  lead,
  children,
}: {
  current: (typeof pages)[number]['id'];
  title: string;
  updated: string;
  lead: string;
  children: ReactNode;
}) {
  return (
    <>
      <Header />
      <div className="container-site flex flex-wrap gap-x-[72px] gap-y-10 pb-24 pt-[72px]">
        <nav aria-label="Legal" className="flex min-w-[200px] flex-1 flex-col gap-0.5 self-start text-[15px]">
          <h2 className="pb-2 text-[13px] font-normal text-text-muted">Legal</h2>
          {pages.map((p) => (
            <Link
              key={p.id}
              href={p.href}
              aria-current={p.id === current ? 'page' : undefined}
              className="flex min-h-[44px] items-center rounded-lg border border-transparent px-3.5 text-text-muted hover:text-text aria-[current=page]:border-border aria-[current=page]:bg-bg-elevated aria-[current=page]:font-medium aria-[current=page]:text-text"
            >
              {p.label}
            </Link>
          ))}
        </nav>
        <main id="main" className="flex min-w-0 max-w-[760px] flex-[999] basis-[560px] flex-col gap-10 leading-relaxed">
          <header className="flex flex-col gap-3">
            <h1 className="text-[clamp(34px,4vw,48px)] font-bold leading-[1.1] tracking-[-0.03em]">{title}</h1>
            <p className="font-mono text-[13px] text-text-muted">Last updated: {updated}</p>
            <p className="text-lg text-text-muted">{lead}</p>
          </header>
          {children}
        </main>
      </div>
      <Footer />
    </>
  );
}

export function LegalSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 text-text-muted [&_h3]:mt-2 [&_h3]:text-[17px] [&_h3]:font-semibold [&_h3]:text-text [&_li]:pl-1 [&_ul]:flex [&_ul]:list-disc [&_ul]:flex-col [&_ul]:gap-2 [&_ul]:pl-5">
      <h2 className="text-2xl font-bold tracking-tight text-text">{title}</h2>
      {children}
    </section>
  );
}
