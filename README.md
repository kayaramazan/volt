# Chita

A fast, local-first API client. The Postman alternative that doesn't slow down your laptop.

## What's in this repo

```
volt/
├── apps/
│   ├── desktop/        # Electron + React app — the product
│   ├── cli/            # `volt` CLI — send saved requests from the terminal
│   └── backend/        # NestJS — sync server (optional for users; required for teams)
├── packages/
│   ├── shared/         # Zod schemas, IPC contracts, sync types
│   └── db/             # Prisma client for backend (Postgres)
├── deploy/             # Production reverse proxy config (Caddy)
├── scripts/            # Server setup, backup restore
└── docs/               # Stage 1-5 planning documents
```

The desktop app has its own SQLite schema (Drizzle ORM) bundled within `apps/desktop/electron/core/db/`. The backend has its own Postgres schema in `packages/db/`.

## Quick start (dev)

```bash
pnpm install
pnpm --filter @volt/shared build
pnpm dev:desktop          # Electron window opens — no backend needed
```

To also run the sync backend (accounts, cross-device sync, teams):

```bash
docker compose up -d                      # Postgres on :5432
cp .env.example packages/db/.env
cp .env.example apps/backend/.env
pnpm db:generate:backend
pnpm db:migrate:backend
pnpm db:seed:backend
pnpm dev                                  # backend (port 4000) + desktop
```

Full instructions — prerequisites, CLI, installers, the macOS widget, environment variables, deployment, troubleshooting — are in **[docs/SETUP.md](docs/SETUP.md)**.

## Demo account (created by seed)

After running the backend seed:

- Email: `demo@volt.test`
- Password: `volt-demo-1234`

## Commands

| Command | Purpose |
|---------|---------|
| `pnpm dev` | Run desktop + backend in parallel |
| `pnpm dev:desktop` | Just the Electron app (fully usable without backend) |
| `pnpm dev:backend` | Just the backend |
| `pnpm typecheck` | TypeScript check across all workspaces |
| `pnpm lint` | ESLint + Prettier check |
| `pnpm test` | Run all tests |
| `pnpm build` | Production builds |
| `pnpm volt <command>` | Run the CLI (`pnpm volt --help`) |
| `pnpm --filter @volt/desktop build:mac` | Build macOS .dmg (includes the Quick Run widget when signed) |
| `pnpm --filter @volt/desktop build:win` | Build Windows .exe |
| `pnpm --filter @volt/desktop build:linux` | Build AppImage + .deb |
| `pnpm --filter @volt/desktop release:mac <x.y.z>` | Build the macOS app and publish it as a GitHub Release (picked up by auto-update) |

## Auto-update

The desktop app updates itself from **GitHub Releases** of `kayaramazan/chita-releases` (a public, release-only repository; the source repository is private) — no installer, no manual drag-to-Applications. Code: `apps/desktop/electron/core/update/updater.ts`.

### What the user sees

- ~15 s after launch, then every 4 hours, Chita checks for a newer release.
- With **auto-update on** (default) the update downloads silently. When it's ready a card appears bottom-left: **Restart now** installs it immediately; otherwise it installs the next time Chita quits.
- With auto-update off, the card offers **Download & install** instead.
- Manual check: **Chita → Check for Updates…** (menu), or **Settings → Updates** (status, *Check now*, auto-update toggle, release notes).

### How it works

1. **Check** — `GET api.github.com/repos/kayaramazan/chita-releases/releases`, skipping drafts and pre-releases. The version is the semver found in the tag (`desktop-0.2.0`, `v0.2.0`, `0.2.0` all work) and must be higher than the running `app.getVersion()`.
2. **Pick asset** — a `.zip` whose name contains `mac` (universal preferred, else the matching arch).
3. **Download** to `~/Library/Application Support/@volt/desktop/updates/`, unpack with `ditto`.
4. **Verify** before it's offered for install:
   - `codesign --verify --deep --strict` passes,
   - `CFBundleIdentifier` is `dev.volt.app`,
   - `CFBundleShortVersionString` equals the release version.
5. **Install** — a detached shell script waits for Chita to exit, moves the old bundle aside, copies the new one into place (restoring the old one if the copy fails), clears quarantine and relaunches (unless it was install-on-quit).

Why not `electron-updater`? On macOS it relies on Squirrel.Mac, which only accepts updates signed to the running app's designated requirement — effectively a Developer ID + notarization pipeline. Chita is built on developers' machines with development certificates, so the macOS flow is done by hand.

**Limits**

- In-app install needs the packaged **macOS** app in a writable folder (e.g. `/Applications`). Dev builds never update; an app run from a DMG or App Translocation only checks.
- **Windows / Linux**: check only — *Download* opens the release page.
- The release zip must contain a **validly signed** app. The CI workflow (`.github/workflows/release.yml`) has no signing secrets today, so its builds fail verification — publish macOS releases with the script below.

### Publishing a release

```bash
pnpm --filter @volt/desktop release:mac 0.2.0 --notes "Folder auth & headers"
# --draft          create as draft (not visible to the updater until published)
# VOLT_RELEASE_REPO=owner/repo   publish somewhere else (testing)
```

The script (`apps/desktop/scripts/release-mac.sh`):

1. sets `apps/desktop/package.json` → `version`,
2. builds `@volt/shared`, the widget, the renderer and a **universal** `Chita.app` signed with your local identity,
3. checks the built version and signature, zips it with `ditto` as `Chita-<v>-mac-universal.zip`,
4. creates release `desktop-<v>` on GitHub with the zip attached (needs `gh auth login`).

Commit the version bump afterwards. Every installed Chita picks the release up on its next check.

## Architecture overview

Chita is **offline-first**. Your local SQLite file (`volt.db` in the app's user-data directory) is the source of truth. The backend is a mirror that other devices and teammates pull from. Last-write-wins sync with visible conflict resolution: nothing is silently lost.

See `docs/SETUP.md` to get running, `docs/02-tech-stack.md` for the full architecture and `docs/03-roadmap.md` for the build plan.

## License

Proprietary. Source-available for transparency, not for redistribution.
