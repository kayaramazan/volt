import type { Metadata } from 'next';
import { Footer } from '@/components/Footer';
import { Header } from '@/components/Header';
import { PricingPlans } from '@/components/PricingPlans';
import { pricing } from '@/content/site';

export const metadata: Metadata = {
  title: 'Pricing',
  description: `Free on your own. Per-seat when you bring a team. Every paid plan starts with a ${pricing.trialDays}-day trial.`,
};

const cell = 'px-5 py-[13px]';

export default function PricingPage() {
  return (
    <>
      <Header current="pricing" />
      <main id="main">
        <section className="container-site flex flex-col items-center gap-5 pb-8 pt-[88px] text-center">
          <h1 className="text-[clamp(36px,4.6vw,60px)] font-bold leading-[1.06] tracking-[-0.03em]">
            Pricing that fits how you work.
          </h1>
          <p className="max-w-[620px] text-[19px] text-text-muted">
            Free on your own. Per-seat when you bring a team. Every paid plan starts with a {pricing.trialDays}-day
            trial.
          </p>
        </section>

        <section aria-label="Plans" className="container-site pb-[88px]">
          <PricingPlans />
        </section>

        <section className="container-site flex flex-col gap-6 pb-24">
          <h2 className="text-[28px] font-bold tracking-tight">Compare plans</h2>
          <div className="relative overflow-x-auto rounded-xl border border-border" tabIndex={0} role="region" aria-label="Plan comparison">
            <table className="w-full min-w-[720px] border-collapse text-left text-[15px]">
              <thead>
                <tr className="bg-bg-elevated">
                  <th scope="col" className="w-2/5 px-5 py-3.5 font-medium text-text-muted">
                    Limits and features
                  </th>
                  <th scope="col" className="px-5 py-3.5 font-semibold">
                    Free
                  </th>
                  <th scope="col" className="px-5 py-3.5 font-semibold">
                    Pro
                  </th>
                  <th scope="col" className="px-5 py-3.5 font-semibold text-accent">
                    Business
                  </th>
                </tr>
              </thead>
              <tbody>
                {pricing.comparison.map(([label, ...values]) => (
                  <tr key={label} className="border-t border-border">
                    <th scope="row" className={`${cell} font-normal text-text-soft`}>
                      {label}
                    </th>
                    {values.map((v, i) => (
                      <td key={i} className={`${cell} ${v === null ? 'text-text-muted' : ''}`}>
                        {v ?? (
                          <>
                            <span aria-hidden="true">—</span>
                            <span className="sr-only">Not included</span>
                          </>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-sm text-text-muted">
            Everything works offline on every plan. Limits apply to synced data only.
          </p>
        </section>

        <section className="border-t border-border bg-bg-subtle">
          <div className="container-site flex flex-wrap gap-x-[72px] gap-y-10 py-[88px]">
            <h2 className="min-w-[240px] flex-1 text-[32px] font-bold leading-[1.15] tracking-tight">
              Questions, answered.
            </h2>
            <dl className="grid min-w-0 flex-[3] basis-[560px] grid-cols-1 gap-x-12 gap-y-8 md:grid-cols-2">
              {pricing.faq.map((item) => (
                <div key={item.q} className="flex flex-col gap-1.5">
                  <dt className="text-[17px] font-semibold">{item.q}</dt>
                  <dd className="text-[15px] text-text-muted">{item.a}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
