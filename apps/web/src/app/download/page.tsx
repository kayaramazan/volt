import type { Metadata } from 'next';
import Image from 'next/image';
import { DownloadOptions } from '@/components/DownloadOptions';
import { Footer } from '@/components/Footer';
import { Header } from '@/components/Header';
import { release, site } from '@/content/site';
import { withBase } from '@/lib/base-path';

export const metadata: Metadata = {
  title: 'Download',
  description: 'Download Chita for macOS, Windows or Linux. Free, no account needed.',
};

const steps = [
  { title: 'Open Chita.', body: 'Nothing to sign up for.' },
  { title: 'Bring a request.', body: 'Paste a cURL command, or import your Postman collection.' },
  { title: 'Press Send.', body: 'The response is saved to your local history.' },
] as const;

export default function DownloadPage() {
  return (
    <>
      <Header current="download" />
      <main id="main">
        <section className="container-site flex flex-col items-center gap-5 pb-[88px] pt-[88px] text-center">
          <Image src={withBase('/app-icon.png')} alt="" width={72} height={72} priority />
          <h1 className="text-[clamp(36px,4.6vw,60px)] font-bold leading-[1.06] tracking-[-0.03em]">Download Chita</h1>
          <p className="text-[19px] text-text-muted">Free. No account needed.</p>
          <DownloadOptions />
        </section>

        <section className="border-t border-border bg-bg-subtle">
          <div className="container-site flex flex-col gap-10 py-[88px]">
            <h2 className="text-[32px] font-bold leading-[1.15] tracking-tight">Sending in three steps.</h2>
            <ol className="grid grid-cols-1 gap-10 md:grid-cols-3">
              {steps.map((s, i) => (
                <li key={s.title} className="flex flex-col gap-2 border-t border-border pt-5">
                  <span aria-hidden="true" className="eyebrow">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <h3 className="text-[19px] font-semibold">{s.title}</h3>
                  <p className="text-[15px] text-text-muted">{s.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {release.cliInstall && (
          <section className="border-t border-border">
            <div className="container-site flex flex-wrap items-center gap-x-[72px] gap-y-10 py-[88px]">
              <div className="flex min-w-[300px] flex-1 flex-col gap-3">
                <p className="eyebrow">CLI</p>
                <h2 className="text-[32px] font-bold leading-[1.15] tracking-tight">
                  The same requests, from your terminal.
                </h2>
                <p className="text-text-muted">
                  Run saved requests in scripts and CI with the collections and environments you already have.
                </p>
              </div>
              <div className="min-w-0 flex-[1.3] basis-[440px] overflow-x-auto rounded-xl border border-border bg-bg-elevated">
                <div className="border-b border-border px-4 py-2.5 text-[13px] text-text-muted">Terminal</div>
                <pre className="m-0 p-5 font-mono text-sm leading-[1.8]">
                  <span className="text-text-muted">$</span> {release.cliInstall}
                  {'\n'}
                  <span className="text-text-muted">$</span> chita send &quot;Billing API/List invoices&quot; --env Staging
                  {'\n'}
                  <span className="text-success">200 OK</span> <span className="text-text-muted">· 42 ms · 1.8 KB</span>
                </pre>
              </div>
            </div>
          </section>
        )}

        <section className="border-t border-border bg-bg-subtle">
          <div className="container-site grid grid-cols-1 gap-10 py-16 text-[15px] md:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <h2 className="text-[17px] font-semibold">Updates itself</h2>
              <p className="text-text-muted">
                Chita downloads new versions in the background. You&apos;ll be asked before it restarts.
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <h2 className="text-[17px] font-semibold">System requirements</h2>
              <p className="text-text-muted">
                macOS {release.minMacos}+, Windows 10+, or a 64-bit Linux desktop.
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <h2 className="text-[17px] font-semibold">What&apos;s new</h2>
              <p className="text-text-muted">
                {site.releaseNotesUrl ? (
                  <>
                    Every release is listed in the{' '}
                    <a href={site.releaseNotesUrl} className="text-text underline hover:text-accent">
                      release notes
                    </a>
                    .
                  </>
                ) : (
                  'Release notes are published with every version.'
                )}
              </p>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
