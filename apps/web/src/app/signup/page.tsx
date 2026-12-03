import type { Metadata } from 'next';
import { AuthFrame } from '@/components/account/AuthFrame';
import { FrameGuard } from '@/components/account/FrameGuard';
import { SignUpBelow, SignUpForm } from '@/components/account/SignUpForm';

export const metadata: Metadata = {
  title: 'Create an account',
  robots: { index: false, follow: true },
};

export default function SignUpPage() {
  return (
    <FrameGuard>
      <AuthFrame below={<SignUpBelow />}>
        <SignUpForm />
      </AuthFrame>
    </FrameGuard>
  );
}
