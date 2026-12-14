import type { Metadata } from 'next';
import { LegalLayout, LegalSection } from '@/components/LegalLayout';
import { site } from '@/content/site';

export const metadata: Metadata = {
  title: 'Privacy policy',
  description: 'What Chita stores, where, and what it never collects.',
};

export default function PrivacyPage() {
  return (
    <LegalLayout
      current="privacy"
      title="Privacy policy"
      updated={site.legalUpdated}
      lead="A plain-English policy. We've kept it short and direct."
    >
      <section className="flex flex-col gap-3.5 rounded-[14px] border border-accent-border bg-accent-bg p-7">
        <h2 className="text-xl font-semibold">The short version</h2>
        <ul className="flex list-disc flex-col gap-2 pl-5 text-neutral-200">
          <li>Chita stores your API requests on your computer, not in our cloud.</li>
          <li>We store data on our servers only if you sign in and turn on sync.</li>
          <li>We never see the URLs you call, or the bodies and responses you send and receive.</li>
          <li>Secrets and request history never leave your device.</li>
          <li>The desktop app has no analytics, crash reporting or telemetry.</li>
        </ul>
      </section>

      <LegalSection title="What we collect">
        <h3>If you use Chita without an account</h3>
        <p>Nothing. Chita does not connect to our servers.</p>
        <h3>If you create an account</h3>
        <p>
          Your email and name, a hashed password, and a list of your devices (label, operating system, app version,
          last seen) so you can review and revoke sessions.
        </p>
        <h3>If you sign in with Google</h3>
        <p>
          Google tells us your name, your email address and an identifier for your Google account. We do not get
          access to anything else in your Google account.
        </p>
        <h3>If you sync</h3>
        <p>
          Your collections, requests, environments, global variables, chains and mock definitions are stored on our
          servers, encrypted at rest. Values marked as secret stay on your device.
        </p>
        <h3>If you work in a team</h3>
        <p>
          Change history (who edited what, kept for up to 90 days), comments and mentions, and notifications.
          Presence, meaning which request a member has open, is shown live and not stored.
        </p>
        <h3>If you belong to a company account</h3>
        <p>Company admins can see members, roles and the audit log.</p>
        <h3>If you pay</h3>
        <p>Polar, our merchant of record, processes your payment. We store your plan, its status and a Polar customer ID, never card numbers.</p>
      </LegalSection>

      <LegalSection title="What we never collect">
        <ul>
          <li>The URLs you call when you send requests</li>
          <li>Response bodies or headers</li>
          <li>When or how often you send a request</li>
          <li>Your request history</li>
          <li>Crash reports or usage analytics</li>
        </ul>
      </LegalSection>

      <LegalSection title="What you publish">
        <p>
          A documentation page you publish from a collection is public. Anyone with the address can read it until you
          unpublish it.
        </p>
      </LegalSection>

      <LegalSection title="Who we share data with">
        <p>
          Only the services we need to run Chita: our hosting provider (Amazon Web Services, Stockholm, Sweden),
          Polar for payments, and our email provider (Güzel Hosting) for invites, verification, password resets and
          the notification emails you can turn off. We do not sell data.
        </p>
      </LegalSection>

      <LegalSection title="How long we keep it">
        <p>
          Synced data is kept while your account is active. A deleted workspace can be restored for 30 days and is
          then removed for good. Delete your account and everything on our servers goes with it.
        </p>
      </LegalSection>

      <LegalSection title="Your rights">
        <p>You can export, correct or delete your data at any time, from the app or by writing to us.</p>
      </LegalSection>

      <LegalSection title="Contact">
        <p>
          {site.company}
          {site.companyAddress ? `, ${site.companyAddress}` : ''}.{' '}
          {site.contactEmail ? (
            <>
              Write to{' '}
              <a href={`mailto:${site.contactEmail}`} className="text-text underline hover:text-accent">
                {site.contactEmail}
              </a>
              .
            </>
          ) : (
            <>
              Write to us through{' '}
              <a href={site.contactUrl} className="text-text underline hover:text-accent">
                {site.contactUrl.replace('https://', '')}
              </a>
              .
            </>
          )}
        </p>
      </LegalSection>
    </LegalLayout>
  );
}
