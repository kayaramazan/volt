import type { Metadata } from 'next';
import { FrameGuard } from '@/components/account/FrameGuard';
import { AuthFrame } from '@/components/account/AuthFrame';
import { ForgotPasswordForm } from '@/components/account/ForgotPasswordForm';

export const metadata: Metadata = {
  title: 'Reset your password',
  robots: { index: false, follow: true },
};

export default function ForgotPasswordPage() {
  return (
    <FrameGuard>
      <AuthFrame>
      <ForgotPasswordForm />
      </AuthFrame>
    </FrameGuard>
  );
}
