import type { Metadata } from 'next';
import { LegalLayout, LegalSection } from '@/components/LegalLayout';
import { pricing, site } from '@/content/site';

// DRAFT. The structure and the product facts are in place; the legal wording
// (entity, jurisdiction, refunds, liability) needs a lawyer before launch.
// The page is kept out of search engines until then.
export const metadata: Metadata = {
  title: 'Terms of service',
  description: 'The terms for using Volt and its paid plans.',
  robots: { index: false },
};

export default function TermsPage() {
  return (
    <LegalLayout
      current="terms"
      title="Terms of service"
      updated="[DATE]"
      lead="Draft. These terms are not final and have not had a legal review."
    >
      <LegalSection title="Who we are">
        <p>
          Volt is provided by {site.company}, {site.companyAddress}.
        </p>
      </LegalSection>

      <LegalSection title="Your account">
        <p>
          You can use Volt without an account. If you create one, keep your sign-in details safe and tell us if you
          think someone else has used them. You are responsible for what happens under your account.
        </p>
      </LegalSection>

      <LegalSection title="Acceptable use">
        <p>
          Use Volt only with systems you are allowed to send requests to. Do not use our sync service to store or
          share unlawful content, or try to disrupt it for others.
        </p>
      </LegalSection>

      <LegalSection title="Your content">
        <p>
          Your collections, requests and everything else you create stay yours. You give us permission to store and
          transmit what you sync, only so the service can work.
        </p>
      </LegalSection>

      <LegalSection title="Paid plans">
        <ul>
          <li>Plans are billed monthly or yearly, in advance. Company plans are charged per seat.</li>
          <li>
            Paid plans start with a {pricing.trialDays}-day trial. You are not charged if you cancel before it ends.
          </li>
          <li>Plans renew automatically until you cancel. You can cancel at any time from the billing screen.</li>
          <li>
            When a plan ends, synced workspaces over the Free limits become read-only. We do not delete them.
          </li>
          <li>Seats added during a period are charged for the rest of that period. [PRORATION TERMS]</li>
        </ul>
      </LegalSection>

      <LegalSection title="Refunds">
        <p>[REFUND POLICY]</p>
      </LegalSection>

      <LegalSection title="Availability and changes">
        <p>
          The desktop app works offline and does not depend on our servers. We aim to keep sync available but do not
          guarantee it. If we change these terms in a way that matters, we will tell account holders by email first.
        </p>
      </LegalSection>

      <LegalSection title="Ending your account">
        <p>
          You can delete your account at any time. We remove your data from our servers; data on your devices stays
          with you. We may suspend an account that breaks these terms.
        </p>
      </LegalSection>

      <LegalSection title="Liability and governing law">
        <p>[LIABILITY TERMS] These terms are governed by the laws of [JURISDICTION].</p>
      </LegalSection>
    </LegalLayout>
  );
}
