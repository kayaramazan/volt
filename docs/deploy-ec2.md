# Deploy the API on AWS EC2

One instance runs everything with `docker-compose.prod.yml`:

| Service | What it does |
|---|---|
| `caddy` | HTTPS on 80/443. Gets and renews the certificate by itself, proxies to the backend |
| `backend` | The NestJS API (sync, accounts, teams) |
| `migrate` | Applies database migrations on every start, then exits |
| `postgres` | PostgreSQL 16, data in the `postgres-data` volume |
| `backup` | Daily database dump to `./backups`, kept for 7 days |

The website is not part of this stack; it is a static site (GitHub Pages). The image is built on the instance, so no container registry is needed.

## 1. Create the instance

- **AMI:** Ubuntu Server 24.04 LTS.
- **Type:** `t3.small` or `t4g.small` (2 GB RAM) or larger. Both x86 and ARM work. A 1 GB instance can run the stack but may run out of memory while building.
- **Storage:** 20 GB gp3 or more.
- **Security group:** inbound 80 and 443 from anywhere, 22 from your own IP. Nothing else; the database is not exposed.
- **Elastic IP:** allocate one and attach it, so the address survives a stop and start.

## 2. Point a domain at it

Create a DNS `A` record for the API host name (for example `api.example.com`) with the Elastic IP. Caddy needs this before the first start, and ports 80 and 443 must be reachable, or it cannot get a certificate.

For the website's account area to work later, the site and the API must share a domain (`example.com` and `api.example.com`).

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
| `SMTP_URL`, `MAIL_FROM` | no | Outgoing mail. Without them no mail is sent and invites are shared by link. EC2 blocks port 25: use 465 or 587 |
| `WEB_ORIGINS`, `WEB_APP_URL` | no | Website origin that may sign in with a cookie (same domain as the API, https) |
| `STRIPE_*`, `APP_URL` | no | Billing; off without `STRIPE_SECRET_KEY` |
| `TRUST_PROXY_HOPS` | no | `1` by default. `2` if a load balancer or CDN sits in front of Caddy |

## 5. Point the desktop app at it

Packaged builds use the API host compiled into the app (`getApiBase` in `apps/desktop/electron/core/auth/manager.ts`). Change it to `https://<API_DOMAIN>` before a release. To try an installed build against the new server without a release, start it with `VOLT_API_URL=https://<API_DOMAIN>` in its environment.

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
