import type { Metadata } from 'next';
import { FrameGuard } from '@/components/account/FrameGuard';
import { AuthFrame } from '@/components/account/AuthFrame';
import { SignInBelow, SignInForm } from '@/components/account/SignInForm';

export const metadata: Metadata = {
  title: 'Sign in',
  robots: { index: false, follow: true },
};

export default function SignInPage() {
  return (
    <FrameGuard>
      <AuthFrame below={<SignInBelow />}>
      <SignInForm />
      </AuthFrame>
    </FrameGuard>
  );
}
