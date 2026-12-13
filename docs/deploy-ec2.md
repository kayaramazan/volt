# Deploy the API and the website on AWS EC2

One instance runs everything with `docker-compose.prod.yml`:

| Service | What it does |
|---|---|
| `caddy` | HTTPS on 80/443. Gets and renews certificates by itself, proxies to the backend and serves the website |
| `backend` | The NestJS API (sync, accounts, teams) |
| `migrate` | Applies database migrations on every start, then exits |
| `postgres` | PostgreSQL 16, data in the `postgres-data` volume |
| `backup` | Daily database dump to `./backups`, kept for 7 days |

The website is optional: set `SITE_DOMAIN` and the same instance serves it, with sign-in and the account area (see [The website](#the-website)). The images are built on the instance, so no container registry is needed.

## 1. Create the instance

- **AMI:** Ubuntu Server 24.04 LTS.
- **Type:** `t3.small` or `t4g.small` (2 GB RAM) or larger. Both x86 and ARM work. A 1 GB instance can run the stack but may run out of memory while building.
- **Storage:** 20 GB gp3 or more.
- **Security group:** inbound 80 and 443 from anywhere, 22 from your own IP. Nothing else; the database is not exposed.
- **Elastic IP:** allocate one and attach it, so the address survives a stop and start.

## 2. Point a domain at it

Create a DNS `A` record for the API host name (for example `api.example.com`) with the Elastic IP. Caddy needs this before the first start, and ports 80 and 443 must be reachable, or it cannot get a certificate.


## 3. Install and start

```bash
ssh ubuntu@<elastic-ip>
git clone https://github.com/kayaramazan/volt.git chita && cd chita
sudo bash scripts/setup-ec2.sh        # Docker, swap on small instances, .env with a random DB password
exit                                   # log out and in again so your user can run docker
```

```bash
ssh ubuntu@<elastic-ip>
cd chita
nano .env                              # set API_DOMAIN and ACME_EMAIL
docker compose -f docker-compose.prod.yml up -d --build
```

The first build takes a few minutes. Then:

```bash
docker compose -f docker-compose.prod.yml ps        # backend: healthy, migrate: exited (0)
curl https://<API_DOMAIN>/health                    # {"status":"ok",...}
```

If the certificate does not arrive, read `docker compose -f docker-compose.prod.yml logs caddy`: the usual causes are a DNS record that does not point here yet or a closed port 80.

## 4. Settings

All settings live in `.env` (see `.env.production.example`). After a change run `docker compose -f docker-compose.prod.yml up -d`.

| Variable | Needed | Meaning |
|---|---|---|
| `API_DOMAIN` | yes | Public host name of the API |
| `ACME_EMAIL` | yes | Contact address for the certificate authority |
| `DB_PASSWORD` | yes | Database password; letters and digits only. Do not change it after the first start: the database keeps the first one |
| `SITE_DOMAIN` | no | Host name of the website; see [The website](#the-website) |
| `SMTP_URL`, `MAIL_FROM` | no | Outgoing mail. Without them no mail is sent and invites are shared by link. EC2 blocks port 25: use 465 or 587 |
| `WEB_ORIGINS`, `WEB_APP_URL` | no | Only when the website is hosted elsewhere: its origin (same domain as the API, https) |
| `POLAR_*` | no | Billing through Polar; off without `POLAR_ACCESS_TOKEN`. See [Billing (Polar)](#billing-polar) |
| `TRUST_PROXY_HOPS` | no | `1` by default. `2` if a load balancer or CDN sits in front of Caddy |

## 5. Point the desktop app at it

Packaged builds use the API host compiled into the app (`getApiBase` in `apps/desktop/electron/core/auth/manager.ts`). Change it to `https://<API_DOMAIN>` before a release. To try an installed build against the new server without a release, start it with `VOLT_API_URL=https://<API_DOMAIN>` in its environment.

## Email

Without `SMTP_URL` the server sends no mail: no verification, no password reset, invites are shared by link. Any SMTP sender works.

1. Create a sender (a mailbox such as `no-reply@your-domain` at your host, or SMTP credentials at Resend or Amazon SES). EC2 blocks port 25: use 465 or 587.
2. Add to `.env`. URL-encode special characters in the user name and password (`@` is `%40`).

   ```
   SMTP_URL=smtps://<user>:<password>@<host>:465
   MAIL_FROM="Chita <no-reply@your-domain>"
   ```

3. Restart, then send yourself a test message:

   ```bash
   docker compose -f docker-compose.prod.yml up -d
   docker compose -f docker-compose.prod.yml exec backend node dist/mail/mail-test.js you@example.com
   ```

   It prints the mail server's answer. The backend log says `mail: SMTP (<host>)` at startup.

The sending domain needs SPF and DKIM records for the sender you chose, or mail lands in spam. The server mails: address verification, password reset, a notice after a password change, team and company invites, and mentions and comment replies (each person can turn those off in the app's Notifications dialog).

## Google sign-in

Off until both values are set. In the [Google Cloud console](https://console.cloud.google.com/):

1. **OAuth consent screen**: external, app name, support email; scopes `openid`, `email`, `profile`; publish it (a screen left in "Testing" only lets listed test users in).
2. **Credentials → Create credentials → OAuth client ID**, type **Web application**, with this authorized redirect URI (exact, no trailing slash):

   ```
   https://<API_DOMAIN>/api/auth/google/callback
   ```

3. Add to `.env` and restart:

   ```
   GOOGLE_CLIENT_ID=<...>.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=<...>
   ```

The backend log says `Google sign-in: on`, and "Continue with Google" appears on the website and in the desktop app (the desktop needs a build that has the button). One client serves both: the desktop app signs in through the system browser and never holds the secret.

Signing in with Google uses the account that has the same email address, or creates one. An account that never verified its address loses its password at that moment (sessions too); "Forgot password" sets a new one.

## Billing (Polar)

Paid plans are sold through [Polar](https://polar.sh). Billing is off until `POLAR_ACCESS_TOKEN` is set; everything else works without it. The website's account area must be reachable first (`WEB_ORIGINS` and `WEB_APP_URL`), because checkout and the billing portal return there.

In the Polar dashboard, in the **production** organization (the sandbox is a separate account with its own token, products and webhook):

1. **Products** — four subscription products, one per plan and interval:

   | Product | Price | Pricing |
   |---|---|---|
   | Pro, monthly | $6 / month | fixed |
   | Pro, yearly | $60 / year | fixed |
   | Business, monthly | $9 / seat / month | seat-based |
   | Business, yearly | $84 / seat / year | seat-based |

   Copy each product id into `POLAR_PRODUCT_PRO_MONTHLY`, `POLAR_PRODUCT_PRO_YEARLY`, `POLAR_PRODUCT_BUSINESS_MONTHLY` and `POLAR_PRODUCT_BUSINESS_YEARLY`.
2. **Access token** — an organization access token with the scopes `checkouts:read`, `checkouts:write`, `subscriptions:read`, `subscriptions:write` and `customer_sessions:write` → `POLAR_ACCESS_TOKEN`.
3. **Webhook** — endpoint `https://<API_DOMAIN>/api/webhooks/polar`, format *Raw*, events `subscription.*`, `checkout.updated` and `order.paid` → its secret goes into `POLAR_WEBHOOK_SECRET`.
4. **Customer portal** — turn off seat changes. Seats are changed in the app, which checks how many are in use.

Then on the server:

```bash
nano .env                                              # the six POLAR_* values; no POLAR_SERVER line
docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml logs backend | grep -i -E "billing|POLAR"
```

The backend logs `billing: Polar (production)` and one warning for each setting that is still missing. To rehearse with the sandbox first, use the sandbox token, product ids and webhook secret and add `POLAR_SERVER=sandbox`; no real payment is taken.
## The website

Set `SITE_DOMAIN` in `.env` and the `caddy` service serves the website (home, pricing, download, guide, sign-in, account) on that name.

- **Use a second host name on the same domain as the API**, for example `example.com` for the site and `api.example.com` for the API. The sign-in cookie is only sent between hosts of one registrable domain, and the API only accepts it from another origin, so the site cannot share the API's host name or live on an unrelated domain.
- Add a DNS `A` record for it with the same Elastic IP, then:

```bash
nano .env                                              # SITE_DOMAIN=example.com
docker compose -f docker-compose.prod.yml up -d --build
```

The site is built into the `caddy` image with the API address fixed inside it, so a change of `API_DOMAIN` or `SITE_DOMAIN` always needs `--build`. The backend is told to accept the site automatically (`WEB_ORIGINS`, `WEB_APP_URL`).

Without `SITE_DOMAIN` nothing is served besides the API. The GitHub Pages copy of the site (`.github/workflows/pages.yml`) is separate and has no sign-in.

## Update

```bash
cd chita && git pull
docker compose -f docker-compose.prod.yml up -d --build
```

Migrations run before the new backend starts. The API is unavailable for a few seconds while the container is replaced; desktop clients retry.

## Logs

```bash
docker compose -f docker-compose.prod.yml logs -f backend
docker compose -f docker-compose.prod.yml logs --tail 100 caddy
```

Container logs are capped at 5 files of 10 MB each.

## Backups and restore

The `backup` service writes `backups/chita-<date>-<time>.sql.gz` once a day and deletes dumps older than 7 days. These files are on the same disk as the database: copy them off the instance (for example `aws s3 sync backups s3://<bucket>/chita/` from cron) and take EBS snapshots.

Make a dump now:

```bash
docker compose -f docker-compose.prod.yml exec backup sh -c \
  'pg_dump -h postgres -U chita chita | gzip > /backups/chita-$(date +%Y%m%d-%H%M%S).sql.gz'
```

Restore one (the API stops while the database is replaced, and the current database is saved to `backups/before-restore-*.sql.gz` first):

```bash
bash scripts/restore-backup.sh backups/chita-20270101-030000.sql.gz
```

## Good to know

- One backend instance only. Live sync events and rate limits are held in memory, so do not scale the `backend` service or put several instances behind a load balancer.
- `docker compose down` keeps the data. `docker compose down -v` deletes the database and the certificates.
- `.github/workflows/deploy.yml` is the older registry-based deploy and is not wired to this setup.
