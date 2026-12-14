# Stage 5 — Release Prep

This document covers everything between "code is written" and "users can download Volt." If you're following the pipeline from scratch, treat this as a checklist.

## 1. Domains + branding

You need one domain for the marketing site and an `api.` subdomain for the backend. Buy at any registrar (Namecheap, Cloudflare Registrar, Porkbun — all fine). Use Cloudflare DNS even if registered elsewhere; the proxied DNS gives you free DDoS protection.

| Subdomain     | Points to               | Purpose                             |
| ------------- | ----------------------- | ----------------------------------- |
| `volt.dev`    | Vercel/Netlify          | Marketing site                      |
| `api.volt.dev`| Hetzner VPS public IP   | Backend API + sync SSE              |
| `releases.volt.dev` | GitHub Releases (redirect) | Optional alias for download links |

**Why a separate API host:** keeps the marketing site fully static and CDN-cached. The backend is on its own box; you can swap that box without touching DNS or the marketing site.

## 2. VPS provisioning (Hetzner)

> **Superseded.** The server setup below (nginx, certbot, `/srv/volt`, `scripts/setup-server.sh`, `scripts/init-tls.sh`) was replaced by the Caddy-based stack in [deploy-ec2.md](deploy-ec2.md). Kept for the reasoning only.

Use Hetzner's CX22 (€4/month, 2 vCPU, 4 GB RAM) for early production. Move to CPX21 (€8/month, 3 vCPU, 4 GB RAM) once you cross ~50 active sync users.

**One-time setup:**

```bash
# After creating the VPS with an SSH key in the Hetzner console:
ssh root@<vps-ip>

# Copy the repo's setup script over (or clone):
curl -fsSL https://raw.githubusercontent.com/<owner>/volt/main/scripts/setup-server.sh > setup.sh
bash setup.sh
```

This installs Docker, creates a `deploy` user, hardens SSH, enables UFW + fail2ban, and prepares `/srv/volt`.

**Add the deploy SSH key:**

```bash
# On your local machine, generate a dedicated key:
ssh-keygen -t ed25519 -C "volt-deploy" -f ~/.ssh/volt-deploy -N ""

# Add the PUBLIC key to the server:
ssh-copy-id -i ~/.ssh/volt-deploy.pub deploy@<vps-ip>

# Store the PRIVATE key as a GitHub secret named DEPLOY_SSH_KEY.
```

**Provision TLS:**

Point `api.volt.dev` DNS at the VPS, wait for propagation (`dig api.volt.dev`), then:

```bash
ssh root@<vps-ip>
bash /srv/volt/scripts/init-tls.sh api.volt.dev contact@volt.dev
```

Certbot installs a systemd timer for automatic renewal every 60 days; the post-renewal hook reloads Nginx.

**Populate `.env`:**

```bash
ssh deploy@<vps-ip>
cat > /srv/volt/.env <<EOF
# Database
POSTGRES_PASSWORD=$(openssl rand -base64 32 | tr -d '=' | head -c 32)
DATABASE_URL=postgresql://volt:\${POSTGRES_PASSWORD}@postgres:5432/volt

# Session signing
SESSION_SECRET=$(openssl rand -base64 48)

# CORS for desktop app — restrict to the Electron protocol
CORS_ORIGINS=app://volt,electron://volt

# Where this API is reachable from (for invite links etc.)
APP_URL=https://volt.dev
API_URL=https://api.volt.dev

NODE_ENV=production
EOF
chmod 600 /srv/volt/.env
```

## 3. Code signing — costs and process

Code signing is *not* optional for the desktop app. Without it:
- macOS Gatekeeper blocks the app entirely; users see "cannot be opened because the developer cannot be verified"
- Windows SmartScreen pops a scary red warning that scares away ~80% of users
- Some Linux package managers reject unsigned packages

| Platform | Required cert                  | Approx. cost           | Provider                |
| -------- | ------------------------------ | ---------------------- | ----------------------- |
| macOS    | Apple Developer Program ID     | $99/year               | developer.apple.com     |
| Windows  | EV Code Signing Certificate    | $300–$600/year         | Sectigo, DigiCert, SSL.com |
| Linux    | None (we ship AppImage + .deb) | $0                     | —                       |

**macOS process:**

1. Enroll in the Apple Developer Program ($99/year); verification takes 1–3 days.
2. Xcode → Settings → Accounts → Manage Certificates → **+** → "Developer ID Application"
   (or create it on developer.apple.com → Certificates).
3. Keychain Access → My Certificates → right-click "Developer ID Application: … (TEAMID)" →
   Export → `.p12` with a password. Export the certificate *with* its private key.
4. `base64 -i cert.p12 | pbcopy`

   The `.p12` should also contain Apple's "Developer ID Certification Authority (G2)"
   intermediate, or codesign reports the identity as not trusted on machines that
   lack it. From a key + `.cer` pair (e.g. a CSR made with openssl):
   `/usr/bin/openssl pkcs12 -export -inkey key.pem -in cert.pem -certfile DeveloperIDG2CA.pem -out cert.p12`
   (`DeveloperIDG2CA.cer` is on apple.com/certificateauthority; use the system
   LibreSSL, since OpenSSL 3 writes a `.p12` that `security import` rejects).
5. GitHub → repo Settings → Secrets and variables → Actions → New repository secret:
   - `MAC_CERTIFICATE_BASE64` → the base64 text
   - `MAC_CERTIFICATE_PASSWORD` → the export password
   - `APPLE_ID` → the Apple Account email of the developer account
   - `APPLE_APP_SPECIFIC_PASSWORD` → account.apple.com → Sign-In and Security → App-Specific Passwords
   - `APPLE_TEAM_ID` → the 10-character Team ID (developer.apple.com → Membership)

   Instead of the three `APPLE_*` values above you can notarize with an App Store
   Connect API key (Users and Access → Integrations → App Store Connect API, role
   Developer): `APPLE_API_KEY` → the full contents of `AuthKey_XXXX.p8`,
   `APPLE_API_KEY_ID` → the key ID, `APPLE_API_ISSUER` → the Issuer ID shown above
   the key list (team keys only; leave it unset for an individual `ApiKey_*.p8`).

How the mac build uses them: electron-builder signs with the certificate, then
`scripts/after-sign.cjs` embeds the widget (re-sealing the bundle) and only then
notarizes and staples (`scripts/notarize.cjs`). electron-builder's own notarization
is off (`mac.notarize: false`) because it runs before the afterSign hook and would
notarize a bundle that is changed afterwards. Notarization is skipped unless the app
is signed with a "Developer ID Application" identity and one of the two credential
sets is complete.

The widget is embedded only when the app is signed by team `7K8SDL5G3Q` (the App
Group prefix in the entitlements). A Developer ID from another team builds a working
app without the widget.

**Windows process:**

1. Buy an EV cert from a CA. EV certs use a hardware token (USB) for signing — modern CAs offer cloud-signing services (e.g. SSL.com eSigner) that work in CI
2. Get the cert as a `.pfx` file (or use SSL.com's HSM-backed cloud signing)
3. Base64-encode and set GitHub secrets:
   - `WIN_CERTIFICATE_BASE64`
   - `WIN_CERTIFICATE_PASSWORD`

The first few signed builds will still show SmartScreen warnings until Microsoft accumulates "reputation" for your cert — this takes ~1 month of regular downloads to clear.

### Cutting a release

The source repository is private, so installers are published to the public
`kayaramazan/chita-releases` repository, which holds only a README and releases. The
in-app updater reads that repository. The workflow writes to it with the
`RELEASES_TOKEN` secret (a token with write access to `chita-releases`; a fine-grained
token limited to that repository with Contents: read and write is enough).

1. Bump `version` in `apps/desktop/package.json` and `release.version` in
   `apps/web/src/content/site.ts`, commit, push to `main`.
2. `git tag desktop-X.Y.Z && git push origin desktop-X.Y.Z`. The tag must match the
   package version or the workflow stops. `-alpha`/`-beta`/`-rc` versions become
   prereleases.
3. `.github/workflows/release.yml` builds on macOS, Windows and Linux and attaches
   these files to a **draft** release:
   `Chita-mac-universal.dmg`, `Chita-mac-universal.zip`, `Chita-Setup-x64.exe`,
   `Chita-linux-x86_64.AppImage`, `Chita-linux-amd64.deb`.
4. Download and try them, write the notes, publish the draft. The website links to
   `https://github.com/kayaramazan/chita-releases/releases/latest/download/<file>`, so the fixed
   names keep the links valid for every release.

Do not publish a release whose mac build is unsigned: the in-app updater on existing
installs rejects it (`codesign --verify` fails), and Apple Silicon Macs report a
downloaded unsigned app as damaged.

**Until you have certs:** ship unsigned builds with a clear note on the download page. Users will need to right-click → Open on macOS and override SmartScreen on Windows.

## 4. Marketing site

Keep it dead simple. Static HTML/Tailwind on Vercel, ~5 sections:

1. **Hero**: one-line pitch + download button + screenshot
2. **Three feature highlights**: speed, offline-first, teams
3. **Screenshots / animation**: 3-4 large images of the actual app
4. **Pricing**: free now, "Teams plan launching late 2026" placeholder
5. **Footer**: privacy, docs, GitHub, contact

Download links should point to `https://github.com/<owner>/volt/releases/latest/download/...` — never to a specific version. GitHub auto-redirects to the latest release.

Skip blogs, careers pages, testimonials at launch. They're noise until you have real users to feed them.

## 5. Auto-update

The app updates itself from GitHub Releases without electron-updater
(`apps/desktop/electron/core/update/updater.ts`): it reads the newest published,
non-prerelease release with a higher semver in its tag, and on macOS downloads the
`*mac*.zip` asset, verifies the signature and bundle id, and swaps the bundle on
restart. Windows and Linux only get a "new version" notice that opens the release page.

**To trigger an update**, publish a release (see "Cutting a release").

**Update channels:** for MVP, single channel (`stable`). Beta channel can be added later by appending `-beta.N` to the version (e.g. `v1.1.0-beta.1`) — the release workflow already marks these as prerelease.

## 6. Telemetry decision

**Decision: no telemetry in MVP.**

Reasoning:
- Privacy is a differentiator for Volt (vs Postman's cloud-first model + recent backlash). Shipping telemetry would undercut that pitch.
- Crash reports are useful, but we can add them as opt-in in v1.1 once we have something specific we want to track.
- Sync analytics (workspaces synced per day, etc.) are derivable from backend logs without extra desktop instrumentation.

If we add opt-in crash reporting later, use Sentry's self-hosted instance (not their SaaS) to keep the privacy story clean.

## 7. Launch checklist

Two weeks before launch:
- [ ] Buy domains + set up DNS
- [ ] Provision Hetzner VPS + run setup script
- [ ] Buy Apple Developer membership + request signing cert (3-day lead time)
- [ ] Set up Postgres backups (cron the `backup.sh` script)
- [ ] Write privacy policy (see `docs/PRIVACY.md`)
- [ ] Build marketing site, deploy to Vercel
- [ ] Set up basic monitoring (UptimeRobot free tier hitting `/api/health`)
- [ ] Postgres volume and backups on encrypted disks (the site and privacy page say synced data is "encrypted at rest"; the app does no encryption of its own, so hosting must provide it)
- [ ] Account deletion in the product: a "Delete account" action (web account settings) that calls the existing backend endpoint, with the confirmation and data-removal copy from the privacy page (KVKK/GDPR). Until then the guide tells users to write to the privacy contact address.
- [ ] Devices list in desktop Settings: the `me` query hard-codes `devices: []` and **Revoke** has no handler — wire both up or remove the section
- [ ] Replace site placeholders used by the user guide: CLI install command, download URLs, versions, sizes, prices (`apps/web/src/content/site.ts`)
- [ ] Polar (sandbox first, then production): four products (Pro $6/mo, $60/yr; Business $9/seat/mo, $84/seat/yr, seat-based), webhook `<api>/api/webhooks/polar` (subscription.*, checkout.updated, order.paid), token scopes as in `.env.example`, `POLAR_*` in the production `.env`
- [ ] Polar customer portal: turn off seat changes (seats are set in the app, which checks the seats in use); check what monthly ↔ yearly switching does against the guide (it says monthly → yearly applies at once, yearly → monthly at renewal)

One week before launch:
- [ ] Buy Windows EV cert (allow extra time for issuance — can be 1-2 weeks)
- [ ] First signed builds of macOS + Linux (ship Windows after EV cert arrives)
- [ ] Tag `v0.1.0`, trigger release workflow
- [ ] Test signed installer on a clean macOS + Linux box
- [ ] Final polish on marketing site

Launch day:
- [ ] Publish the GitHub Release (un-draft)
- [ ] Tweet, post to Hacker News, /r/programming, /r/webdev
- [ ] Watch backend logs + error rate
- [ ] Be online for 6+ hours to respond to issues

Day-1 monitoring priorities:
1. Backend 5xx rate (anything > 1% needs investigation)
2. Sign-up funnel (registers vs first sync)
3. App crash reports filed as GitHub issues (no telemetry, so manual)
4. Public sentiment on the launch threads

## 8. Pricing and monetization timing

From Stage 1: free now, paid teams tier ($8-12/user/month) launching ~6 months in. The trigger is reaching ~500 active sync users, not a calendar date.

For now, the backend treats all users as on the free tier. Stripe integration is deferred — when we add it, it'll be a single Drizzle migration + a Stripe webhook handler.
