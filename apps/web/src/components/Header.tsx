import Link from 'next/link';
import { site } from '@/content/site';
import { Logo } from './Logo';
import { withBase } from '@/lib/base-path';

const nav = [
  { href: '/#features', label: 'Features' },
  { href: '/#mcp', label: 'MCP' },
  { href: '/#teams', label: 'Teams' },
  { href: '/pricing/', label: 'Pricing' },
  { href: '/guide/', label: 'Guide' },
] as const;

export function Header({ current }: { current?: 'pricing' | 'download' | 'guide' }) {
  return (
    <header className="border-b border-border">
      <div className="container-site flex flex-wrap items-center gap-x-8 gap-y-2 py-3">
        <Link href="/" className="flex min-h-[44px] items-center text-xl hover:text-accent" aria-label="Chita home">
          <Logo />
        </Link>
        <nav aria-label="Main" className="flex flex-grow flex-wrap items-center gap-x-7 text-[15px]">
          {nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={(current === 'pricing' && item.label === 'Pricing') || (current === 'guide' && item.label === 'Guide') ? 'page' : undefined}
              className="flex min-h-[44px] items-center text-text-muted hover:text-text aria-[current=page]:text-text"
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-5 text-[15px]">
          {site.signInUrl && (
            <a href={withBase(site.signInUrl)} className="flex min-h-[44px] items-center text-text-muted hover:text-text">
              Sign in
            </a>
          )}
          <Link
            href="/download/"
            className="inline-flex min-h-[44px] items-center rounded-lg bg-accent px-[18px] font-semibold text-bg hover:bg-yellow-300"
          >
            Download
          </Link>
        </div>
      </div>
    </header>
  );
}
