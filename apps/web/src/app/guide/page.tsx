import type { Metadata } from 'next';
import Link from 'next/link';
import { GuideShell } from '@/components/guide/GuideShell';
import { guideSections } from '@/lib/guide/content';

export const metadata: Metadata = {
  title: 'User guide',
  description: 'Learn how to use Chita: requests, collections, team workspaces and more.',
  alternates: { canonical: '/guide/' },
};

export default function GuideIndex() {
  return (
    <GuideShell>
      <h1 className="text-[clamp(34px,4vw,48px)] font-bold leading-[1.1] tracking-[-0.03em]">User guide</h1>
      <p className="mt-3 text-lg text-text-muted">Everything you need to get the most out of Chita.</p>
      <div className="mt-10 flex flex-col gap-10">
        {guideSections().map((s) => (
          <section key={s.name} aria-labelledby={`s-${s.name}`} className="flex flex-col gap-3">
            <h2 id={`s-${s.name}`} className="text-xl font-bold tracking-tight">{s.name}</h2>
            <ul className="grid gap-3 sm:grid-cols-2">
              {s.pages.map((p) => (
                <li key={p.slug}>
                  <Link href={`/guide/${p.slug}/`} className="card flex h-full flex-col gap-1 p-4 hover:border-neutral-600">
                    <span className="font-semibold">{p.meta.title}</span>
                    {p.meta.description && <span className="text-[15px] text-text-muted">{p.meta.description}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </GuideShell>
  );
}
