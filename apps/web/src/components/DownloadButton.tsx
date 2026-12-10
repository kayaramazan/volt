'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { detectOs, osLabel, type Os } from '@/lib/os';

/** Primary call to action. Names the visitor's OS once it is known; the
 *  server-rendered label is the generic one so the HTML is the same for all. */
export function DownloadButton({ className = 'btn-primary' }: { className?: string }) {
  const [os, setOs] = useState<Os | null>(null);
  useEffect(() => {
    setOs(detectOs(navigator.userAgent));
  }, []);
  return (
    <Link href="/download/" className={className}>
      {os ? `Download for ${osLabel[os]}` : 'Download Chita'}
    </Link>
  );
}
