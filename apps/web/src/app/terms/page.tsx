import type { Metadata } from 'next';
import { LegalLayout, LegalSection } from '@/components/LegalLayout';
import { planLimits, pricing, site } from '@/content/site';

// The product facts are in place. The legal wording (refunds, liability) is
// standard wording that has not had a legal review, and the postal address and
// the governing law are still unset in content/site.ts. The page is kept out
// of search engines until then.
export const metadata: Metadata = {
  title: 'Terms of service',
  description: 'The terms for using Chita and its paid plans.',
  robots: { index: false },
};

export default function TermsPage() {
  return (
    <LegalLayout
      current="terms"
      title="Terms of service"
      updated={site.legalUpdated}
      lead="The terms for using Chita and its paid plans, in plain English."
    >
      <LegalSection title="Who we are">
        <p>
          Chita is provided by {site.company}
          {site.companyAddress ? `, ${site.companyAddress}` : ''} (
          <a href={site.companyUrl} className="text-text underline hover:text-accent">
            {site.companyUrl.replace('https://', '')}
          </a>
          ).
        </p>
      </LegalSection>

      <LegalSection title="Your account">
        <p>
          You can use Chita without an account. If you create one, keep your sign-in details safe and tell us if you
          think someone else has used them. You are responsible for what happens under your account.
        </p>
      </LegalSection>

      <LegalSection title="Acceptable use">
        <p>
          Use Chita only with systems you are allowed to send requests to. Do not use our sync service to store or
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
            Paid plans start with a {pricing.trialDays}-day trial. No card is needed and nothing is charged during the
            trial; if you do not buy, there is nothing to cancel.
          </li>
          <li>
            Plans renew automatically until you cancel. You manage your plan, seats and payment details in your
            account on the web, and you can cancel there at any time.
          </li>
          <li>
            Seats you add are charged straight away, prorated for the rest of the period. Seats you remove are freed
            at once; the bill drops from the next renewal, with no refund for the current period. A pending invite
            holds a seat.
          </li>
          <li>
            Switching from monthly to yearly applies at once, prorated. Switching from yearly to monthly applies at
            the next renewal.
          </li>
          <li>
            If a payment fails or a plan ends, your paid limits stay for {planLimits.graceDays} days. After that,
            synced workspaces over the Free limits become read-only until you pay again. We do not delete them.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="Refunds">
        <p>
          Every paid plan starts with a free trial, so you can try it before you pay. Once a billing period has
          started we do not refund it, in full or in part, unless the law where you live gives you that right. If
          you cancel, your plan stays active until the end of the period you paid for.
        </p>
        <p>If you think you were charged by mistake, write to us and we will put it right.</p>
      </LegalSection>

      <LegalSection title="Availability and changes">
        <p>
          The desktop app works offline and does not depend on our servers. We aim to keep sync available but do not
          guarantee it. If we change these terms in a way that matters, we will tell account holders by email first.
        </p>
      </LegalSection>

      <LegalSection title="Ending your account">
        <p>
          You can delete your account at any time, after cancelling any paid plan and handing over a company you own
          that has other members. We remove your data from our servers; data on your devices stays with you. We may
          suspend an account that breaks these terms.
        </p>
      </LegalSection>

      <LegalSection title={site.governingLaw ? 'Liability and governing law' : 'Liability'}>
        <p>
          Chita is provided as it is, without warranties of any kind, as far as the law allows. You are responsible
          for the requests you send with it and for keeping your own copies of data that matters to you.
        </p>
        <p>
          As far as the law allows, we are not liable for indirect or consequential loss, or for lost profits, data
          or business. Our total liability to you is limited to the amount you paid us for Chita in the 12 months
          before the claim. Nothing in these terms limits rights or liability that the law does not allow to be
          limited.
        </p>
        {site.governingLaw && <p>These terms are governed by the laws of {site.governingLaw}.</p>}
      </LegalSection>
    </LegalLayout>
  );
}
