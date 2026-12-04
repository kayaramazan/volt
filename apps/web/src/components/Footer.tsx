import Link from 'next/link';
import { site } from '@/content/site';
import { Logo } from './Logo';

const linkClass = 'flex min-h-[36px] items-center hover:text-accent';

export function Footer() {
  return (
    <footer className="border-t border-border">
      <div className="container-site flex flex-wrap gap-x-[72px] gap-y-10 pb-10 pt-14 text-[15px]">
        <div className="flex min-w-[280px] flex-1 flex-col gap-3">
          <span className="text-lg">
            <Logo size={20} />
          </span>
          <p className="max-w-xs text-text-muted">{site.tagline}</p>
        </div>
        <nav aria-label="Product" className="flex flex-col">
          <h2 className="pb-2 text-[13px] font-normal text-text-muted">Product</h2>
          <Link href="/download/" className={linkClass}>
            Download
          </Link>
          <Link href="/pricing/" className={linkClass}>
            Pricing
          </Link>
          <Link href="/guide/" className={linkClass}>
            User guide
          </Link>
          {site.releaseNotesUrl && (
            <a href={site.releaseNotesUrl} className={linkClass}>
              Release notes
            </a>
          )}
        </nav>
        <nav aria-label="Company" className="flex flex-col">
          <h2 className="pb-2 text-[13px] font-normal text-text-muted">Company</h2>
          <Link href="/privacy/" className={linkClass}>
            Privacy
          </Link>
          <Link href="/terms/" className={linkClass}>
            Terms
          </Link>
          {site.contactEmail && (
            <a href={`mailto:${site.contactEmail}`} className={linkClass}>
              Contact
            </a>
          )}
        </nav>
      </div>
      <div className="container-site pb-10 text-[13px] text-text-muted">
        © {new Date().getFullYear()} {site.company}
      </div>
    </footer>
  );
}
