# @volt/web

The marketing site: home, pricing, download, privacy and terms. Next.js with static export, so the build output in `out/` can be served from any static host or CDN.

```bash
pnpm --filter @volt/web dev     # http://localhost:3100
pnpm --filter @volt/web build   # writes apps/web/out
```

- Copy and every placeholder live in `src/content/site.ts`. A value in `[BRACKETS]` is shown as-is until it is filled in; a `null` hides the element that depends on it (download links, sign in, contact, release notes).
- Colours and fonts match the desktop app's dark theme (`tailwind.config.ts`).
- Source copy: `docs/07-website-content.md`. Design mock-ups: `design/website/`.
- The copy describes the finished roadmap. Before going live, check section 8 of the content doc against what has shipped.
- `terms` is a draft without legal review and is marked `noindex`.
- The account area (`/signin/`, `/signup/`, `/forgot-password/`, `/account/*`) is client-rendered against the API (`NEXT_PUBLIC_API_URL`, default `http://localhost:4000/api`) with the HttpOnly session cookie; the API's `WEB_ORIGINS` must list this site's origin. Role and page rules: `src/lib/account/view.ts`.
- `pnpm --filter @volt/web test` runs the vitest unit tests.

## Deploying

1. Build with the API URL: `NEXT_PUBLIC_API_URL=https://api.volt.dev/api pnpm --filter @volt/web build`, then serve `out/`.
2. **Site and API must be same-site:** one registrable domain, both `https` (e.g. `https://volt.dev` + `https://api.volt.dev`; in dev `http://localhost:3100` + `http://localhost:4000`). The session cookie is `SameSite=Lax`, host-only on the API, `Path=/api`; with the API on another registrable domain (e.g. `*.fly.dev`) the browser never sends it and every call after sign-in answers 401.
3. The backend's `WEB_ORIGINS` must list the site's origin exactly (and `WEB_APP_URL` should be the site URL, for checkout returns and desktop sign-in links).
4. **Response headers:** `public/_headers` (copied to `out/_headers`) sets them for Cloudflare Pages and Netlify. Any other host (nginx, S3/CloudFront, …) must send the same:
   - every path: `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY` (the account pages must never be framed; a `<meta>` CSP cannot do this);
   - `/account/*`, `/signin/*`, `/signup/*`, `/forgot-password/*`: `Referrer-Policy: no-referrer`.
   The account and sign-in pages also render nothing when they detect a frame, but that is only a fallback.
