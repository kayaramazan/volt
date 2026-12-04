import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { GuideShell } from '@/components/guide/GuideShell';
import { allGuidePages, guideNeighbours } from '@/lib/guide/content';

type Params = { slug: string };

export const dynamicParams = false;

export function generateStaticParams(): Params[] {
  return allGuidePages().map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { slug } = await params;
  const page = allGuidePages().find((p) => p.slug === slug);
  if (!page) return {};
  return { title: page.meta.title, description: page.meta.description, alternates: { canonical: `/guide/${slug}/` } };
}

export default async function GuidePage({ params }: { params: Promise<Params> }) {
  const { slug } = await params;
  const page = allGuidePages().find((p) => p.slug === slug);
  if (!page) notFound();
  const { prev, next } = guideNeighbours(slug);
  const toc = page.toc;
  const linkCls = 'card flex min-h-[44px] flex-1 flex-col gap-0.5 p-4 hover:border-neutral-600';
  return (
    <GuideShell
      current={slug}
      aside={
        toc.length > 0 ? (
          <nav aria-label="On this page" className="hidden w-[200px] shrink-0 self-start xl:sticky xl:top-6 xl:block">
            <h2 className="pb-2 text-[13px] font-normal text-text-muted">On this page</h2>
            <ul className="flex flex-col text-[14px]">
              {toc.map((t) => (
                <li key={t.id}>
                  <a href={`#${t.id}`} className={`flex min-h-[32px] items-center text-text-muted hover:text-text ${t.level === 3 ? 'pl-3' : ''}`}>
                    {t.text}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ) : undefined
      }
    >
      <article className="flex flex-col gap-6">
        <header className="flex flex-col gap-3">
          <p className="eyebrow">{page.meta.section}</p>
          <h1 className="text-[clamp(30px,4vw,44px)] font-bold leading-[1.1] tracking-[-0.03em]">{page.meta.title}</h1>
          {page.meta.description && <p className="text-lg text-text-muted">{page.meta.description}</p>}
          {page.meta.plan && (
            <p>
              <span className="plan-badge">{page.meta.plan} plan</span>
            </p>
          )}
        </header>
        <div className="guide-prose" dangerouslySetInnerHTML={{ __html: page.html }} />
        <nav aria-label="Previous and next pages" className="mt-6 flex flex-wrap gap-3">
          {prev && (
            <Link href={`/guide/${prev.slug}/`} rel="prev" className={linkCls}>
              <span className="text-[13px] text-text-muted">Previous</span>
              <span className="font-semibold">{prev.meta.title}</span>
            </Link>
          )}
          {next && (
            <Link href={`/guide/${next.slug}/`} rel="next" className={`${linkCls} sm:text-right`}>
              <span className="text-[13px] text-text-muted">Next</span>
              <span className="font-semibold">{next.meta.title}</span>
            </Link>
          )}
        </nav>
      </article>
    </GuideShell>
  );
}
