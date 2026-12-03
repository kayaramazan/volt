import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { FrameGuard } from '@/components/account/FrameGuard';

// The account area is client-rendered against the API (static export) and
// is not for search engines.
export const metadata: Metadata = {
  title: 'Account',
  robots: { index: false, follow: false },
};

export default function AccountLayout({ children }: { children: ReactNode }) {
  return <FrameGuard>{children}</FrameGuard>;
}
