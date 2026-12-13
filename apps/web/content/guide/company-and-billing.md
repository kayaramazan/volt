---
title: Company, plans and billing
description: How plans, companies, seats, trials and limits work, and what happens when a plan ends.
order: 500
section: Company and billing
---

Plans, companies, seats and billing are managed on the web at your account page. The desktop app shows your plan and limits and links you to the web for changes. For current prices see the [pricing page](/pricing/).

## Plans

| | Free | Pro | Business |
|---|---|---|---|
| Synced personal workspaces | 3 | 20 | 100 |
| Requests per synced workspace | 500 | 5,000 | 20,000 |
| Chain boards per workspace | 10 | 200 | 200 |
| Mocks per collection | 20 | 100 | 100 |
| Change history | 7 days | 30 days | 90 days |
| Public docs pages | 0 | 5 | 50 |
| Team workspaces, comments, folder access, fork and merge | No | No | Yes |
| Company audit log | No | No | Yes |
| Teams per company | n/a | n/a | 10 |

Everything that works locally is free on every plan: sending requests, collections, environments, scripts, mocks and the CLI.

In the desktop app, open **Settings**; the **Plan** section is at the top of **Account**. It shows your plan and trial or grace dates, with a button such as **Upgrade in browser**, **Manage billing in browser** or **Choose a plan**.

![Plan section in the desktop Settings window](company-and-billing-1-dark.png)

### Limits

Limits apply to synced data. When you reach 90% of a limit, Chita shows a line such as "You're using 3 of 3 workspaces." When you hit the limit, the dialog explains it and offers a link to the web (**Add seats in browser** or **Upgrade in browser**). Users who are not owners see "Ask a company owner to upgrade."

## Your account on the web

Sign in on the website and open **Account**.


- **Overview:** your plan, and for companies usage against limits and recent activity.
- **Members:** people in your company and pending invites. Roles are **Owner**, **Admin**, **Member** and **Guest**.
- **Teams:** create teams, rename them and manage their members.
- **Billing:** plan, seats, payment method and invoices. Only the company owner can change billing.
- **Settings:** company name and the company audit log, for owners and admins. The audit log is part of Business.


An account belongs to one company at a time. Your personal workspaces stay yours either way. A member can leave the company: choose **Leave company**. The owner must transfer ownership to an admin first.

### Create a company

Choose **Create a company**. Your Business trial starts at once, with no card needed. You can also create a company by creating a team in the desktop app.

## Trial

- The trial lasts 7 days and needs no card.
- A Business trial includes 10 seats.
- You get one trial per account.
- Start it on the web, or by creating a company.
- If you do not buy, nothing is locked or deleted. Your company moves to the Free plan, which includes one team of up to 5 people with shared workspaces. You just cannot grow past the Free limits.

## Seats

- You pay per member of your company. A pending invite holds a seat.
- Added seats are charged straight away, prorated for the rest of the period.
- Removed seats free up at once, and the bill drops at your next renewal. There is no refund for the current period.
- Switching from monthly to yearly applies at once. Yearly to monthly starts at your next renewal. Make the switch on the web.
- Payments are handled by Polar, our merchant of record, which also adds any sales tax or VAT at checkout. Chita never stores card numbers.

## What happens if

### You downgrade, cancel, or a payment fails

1. For 14 days your paid limits stay and editing continues. The desktop shows "Payment failed. You can keep editing until <date>, then workspaces become read-only. Nothing is deleted."
2. After that, synced workspaces over the Free limits become read-only. The oldest workspaces up to the Free limit stay editable. Nothing is deleted.
3. Pay again, or trim down, and editing returns.


In a read-only workspace Chita says "This workspace is read-only because of your plan." You can still read and send requests. Published docs pages go offline, comments stay readable but no new ones can be written, and change history older than your new window is removed.

### You never paid

Nothing becomes read-only. Your company is on the Free plan: one team of up to 5 people, with shared workspaces inside the Free limits. You just cannot add more than those limits allow.

### A member leaves or is removed

They lose access to the company's teams. Their personal workspaces are not affected.

### A company is deleted

Its team workspaces disappear from members' devices on their next sync (unsynced edits are kept as an "(offline copy)"). Our servers remove them for good after 30 days.

## Not available yet

Company admin and billing are not in the desktop app. Single sign-on, SCIM and domain restriction are not available yet.
