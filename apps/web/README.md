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
- The account area (sign in, company, billing) is designed in `design/website/` but not built; it needs the phase 8 backend.
