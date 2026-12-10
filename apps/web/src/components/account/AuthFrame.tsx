import Link from 'next/link';
import type { ReactNode } from 'react';
import { site } from '@/content/site';
import { Logo } from '../Logo';

/** Sign-in style page frame (design/website/SignIn.html): logo, one centred card, short footer. */
export function AuthFrame({ children, below }: { children: ReactNode; below?: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="px-6 py-5">
        <Link href="/" className="inline-flex min-h-[44px] items-center text-xl hover:text-accent" aria-label="Chita home">
          <Logo />
        </Link>
      </header>
      <main id="main" className="flex flex-grow flex-col items-center justify-center gap-6 px-4 pb-24 pt-8 sm:px-6">
        <div className="flex w-full max-w-[400px] flex-col gap-[22px] rounded-2xl border border-border bg-bg-elevated p-6 sm:p-9">
          {children}
        </div>
        {below}
      </main>
      <footer className="flex flex-wrap justify-center gap-x-6 gap-y-2 border-t border-border px-6 py-5 text-[13px]">
        <Link href="/privacy/" className="py-2 text-text-muted hover:text-accent">
          Privacy
        </Link>
        <Link href="/terms/" className="py-2 text-text-muted hover:text-accent">
          Terms
        </Link>
        {site.contactEmail && (
          <a href={`mailto:${site.contactEmail}`} className="py-2 text-text-muted hover:text-accent">
            Contact
          </a>
        )}
      </footer>
    </div>
  );
}

export function AuthTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h1 className="text-[26px] font-bold tracking-tight">{title}</h1>
      {subtitle && <p className="text-[15px] text-text-muted">{subtitle}</p>}
    </div>
  );
}
