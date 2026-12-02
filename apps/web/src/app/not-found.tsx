import Link from 'next/link';
import { Footer } from '@/components/Footer';
import { Header } from '@/components/Header';

export default function NotFound() {
  return (
    <>
      <Header />
      <main id="main" className="container-site flex flex-col items-center gap-5 py-32 text-center">
        <p className="font-mono text-sm text-accent">404 Not Found</p>
        <h1 className="text-[clamp(32px,4vw,48px)] font-bold tracking-tight">This page doesn&apos;t exist.</h1>
        <p className="text-text-muted">The address may be mistyped, or the page has moved.</p>
        <Link href="/" className="btn-primary mt-2">
          Back to home
        </Link>
      </main>
      <Footer />
    </>
  );
}
