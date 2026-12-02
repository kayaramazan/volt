'use client';

import Link from 'next/link';
import { useState } from 'react';
import { pricing, type BillingPeriod } from '@/content/site';

const periods: ReadonlyArray<{ id: BillingPeriod; label: string }> = [
  { id: 'monthly', label: 'Monthly' },
  { id: 'yearly', label: `Yearly · save ${pricing.yearlySaving}` },
];

export function PricingPlans() {
  const [period, setPeriod] = useState<BillingPeriod>('monthly');
  return (
    <>
      <div className="flex justify-center pb-12">
        <div role="group" aria-label="Billing period" className="flex gap-1 rounded-[10px] border border-border bg-bg-elevated p-1">
          {periods.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={period === p.id}
              onClick={() => setPeriod(p.id)}
              className="min-h-[44px] rounded-[7px] px-5 text-[15px] font-medium text-text-muted transition-colors hover:text-text aria-pressed:bg-accent aria-pressed:text-bg"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>
      <ul className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-3">
        {pricing.plans.map((plan) => (
          <li
            key={plan.id}
            className={`flex flex-col gap-5 rounded-[14px] border p-8 ${
              plan.highlighted ? 'border-accent bg-accent-bg' : 'border-border bg-bg-elevated'
            }`}
          >
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2.5">
                <h2 className="text-xl font-semibold">{plan.name}</h2>
                {plan.highlighted && (
                  <span className="rounded-full border border-[#5C5417] px-2 py-0.5 font-mono text-xs text-accent">
                    For teams
                  </span>
                )}
              </div>
              <p className={`text-[15px] ${plan.highlighted ? 'text-text-soft' : 'text-text-muted'}`}>{plan.audience}</p>
            </div>
            <p className="flex flex-wrap items-baseline gap-2" aria-live="polite">
              <span className="text-[44px] font-bold leading-tight tracking-tight">{plan.price[period]}</span>
              <span className={`text-[15px] ${plan.highlighted ? 'text-text-soft' : 'text-text-muted'}`}>
                {plan.unit[period]}
              </span>
            </p>
            <Link
              href={plan.cta.href}
              className={
                plan.highlighted
                  ? 'btn-primary w-full'
                  : 'btn w-full border border-border bg-bg font-medium hover:border-neutral-600'
              }
            >
              {plan.cta.label}
            </Link>
            <ul className={`flex flex-col gap-2.5 text-[15px] ${plan.highlighted ? 'text-text' : 'text-text-soft'}`}>
              {plan.points.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </>
  );
}
