# Email flow and Google sign-in — roadmap

Two features, in this order. Code for both phases is done (2026-12-13); what is left is the production setup in E1 and under "Setup" in phase G, described step by step in `docs/deploy-ec2.md`.

## Where we start

| Area | State |
|---|---|
| Verification mail on sign-up | Built. Sent only when `SMTP_URL` is set |
| Forgot / reset password | Built (desktop, website, link page). Needs `SMTP_URL` |
| Team and company invites by mail | Built. Without `SMTP_URL` invites are shared by link |
| Mail transport | Built: any SMTP provider through `SMTP_URL` + `MAIL_FROM` |
| Production | **No mail is sent**: `SMTP_URL` is not set on the server |
| Notification mails (mentions, replies) | Not built: notifications are in-app only |
| Security notices (password changed) | Not built |
| Google sign-in | Not built. Accounts are email + password only |

So most of the email flow is a production setup task; the code gaps are small. Google sign-in is new on every layer.

## Phase E — Email

### E1. Turn mail on in production (setup, no code)

Pick one sender and put it in `.env` on the server:

| Option | Setup | Notes |
|---|---|---|
| **Hosting mailbox** (recommended to start) | Create `no-reply@flinksoft.com` in the hosting panel. `flinksoft.com` already has MX, SPF and DMARC there, so no DNS change | Fastest. Shared-hosting senders have hourly limits and weaker deliverability; fine for the first users |
| Resend / Amazon SES | Verify a sending domain (2–3 DNS records), create SMTP credentials | Better deliverability and volume. Move here when sign-ups grow |

```
SMTP_URL=smtps://<user>:<password>@<host>:465
MAIL_FROM="Chita <no-reply@flinksoft.com>"
```

Special characters in the user or password must be URL-encoded (`@` → `%40`). EC2 blocks port 25; use 465 or 587.

### E2. Know that it works (code, done)

- Startup log line `mail: SMTP (<host>)` or `mail: off`, and warnings for a broken setup.
- `mail-test` command: sends one test message through the configured transport and prints the provider's answer.

### E3. Missing mails (code, done)

- **Password changed** notice after a change or a reset, so a takeover is noticed.
- **Mention and reply notifications** by mail, with a per-user switch (`emailNotifications`, on by default), a per-user hourly cap (20), and no mail for a notification the user already read or for an unverified address. The switch is in the desktop Notifications dialog.

### Not in this phase

Billing receipts (Polar sends them), digests, marketing mail, one-click unsubscribe links (the switch is in account settings).

## Phase G — Google sign-in

### Design

Server-side authorization code flow with PKCE. Google only ever talks to the backend; the client secret never leaves it.

```
Website:  /api/auth/google/start?client=web ──► Google ──► /api/auth/google/callback
                                                            └─ sets the session cookie, redirects to the site's /account/

Desktop:  app opens the system browser at /api/auth/google/start?client=desktop&port=…&challenge=…
          ──► Google ──► /api/auth/google/callback
                         └─ redirects to http://127.0.0.1:<port>/?code=<one-time code>
          app: POST /api/auth/google/exchange { code, verifier, device } ──► session token
```

- **State** lives in a short-lived HttpOnly cookie on the API host (state, PKCE verifier, nonce, client kind). No server-side store.
- **Desktop** uses a loopback redirect (RFC 8252) and its own verifier, so another local program that sees the one-time code cannot redeem it. The code lasts 60 s and works once.
- **Accounts**
  - Known Google id → sign in.
  - Same email as an existing account → link it. Google must report the address as verified. If the existing account never verified its email, its password and sessions are dropped at linking, so someone who pre-registered the address cannot keep access.
  - Otherwise → create the account, already verified, without a password.
- A Google-only account can add a password with "Forgot password".
- The buttons appear only when the server has Google configured (`GET /api/auth/providers`).

### Schema

`users.password_hash` becomes nullable; `users.google_sub` (unique, nullable) is added. One migration, no data change.

### Setup (Google Cloud console, done by the owner)

1. OAuth consent screen: app name Chita, support email, scopes `openid email profile`, publish to production.
2. OAuth client of type **Web application** with the redirect URI `https://<API_DOMAIN>/api/auth/google/callback`.
3. `.env` on the server: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.

### Steps

All four steps are done.

| Step | What | Where |
|---|---|---|
| G1 | Schema, provider config, `start` / `callback` / `exchange` / `providers`, account linking, tests | backend, shared, db |
| G2 | "Continue with Google" on sign-in and sign-up | website |
| G3 | "Continue with Google" on the sign-in screen (loopback flow) | desktop |
| G4 | Settings, docs, deploy guide | docs, compose |

### Not in this phase

Other providers (GitHub, Microsoft), unlinking Google from an account, Google One Tap.

## Release

Backend and website go out with a normal server update. The desktop button needs a new desktop build.
