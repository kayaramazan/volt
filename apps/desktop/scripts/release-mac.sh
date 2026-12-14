#!/usr/bin/env bash
# Build the macOS app locally and publish it as a GitHub Release that the
# in-app updater (electron/core/update/updater.ts) picks up.
#
#   pnpm --filter @volt/desktop release:mac 0.2.0 [--notes "What changed"] [--draft]
#
# Steps: bump apps/desktop/package.json → widget + vite + electron-builder
# (universal .app, signed with the local identity) → zip with ditto → create
# release `desktop-<version>` on $VOLT_RELEASE_REPO (default kayaramazan/chita-releases)
# with the zip attached. The updater looks for a *mac*.zip asset and a semver
# in the tag; the app inside must report the same CFBundleShortVersionString.
#
# Prefer the CI release (.github/workflows/release.yml, docs/05-release-prep.md):
# it builds all three platforms with the file names the website links to. The
# tag this script creates also starts that workflow, which stops on its own
# because the release is already published.
set -euo pipefail

VERSION="${1:-}"
shift || true
NOTES=""
DRAFT=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --notes) NOTES="$2"; shift 2 ;;
    --draft) DRAFT="--draft"; shift ;;
    *) echo "unknown option: $1" >&2; exit 1 ;;
  esac
done
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "usage: release-mac.sh <x.y.z> [--notes text] [--draft]" >&2; exit 1; }

REPO="${VOLT_RELEASE_REPO:-kayaramazan/chita-releases}"
TAG="desktop-$VERSION"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then
  echo "release $TAG already exists on $REPO" >&2; exit 1
fi

echo "▶ version $VERSION"
npm pkg set version="$VERSION"

echo "▶ build"
pnpm --filter @volt/shared build
bash scripts/build-widget.sh
npx vite build
rm -rf "release/$VERSION/mac-universal"
npx electron-builder --mac dir --universal --publish never

APP="release/$VERSION/mac-universal/Chita.app"
BUILT="$(/usr/bin/plutil -extract CFBundleShortVersionString raw -o - "$APP/Contents/Info.plist")"
[[ "$BUILT" == "$VERSION" ]] || { echo "built app reports $BUILT, expected $VERSION" >&2; exit 1; }
/usr/bin/codesign --verify --deep --strict "$APP"

ZIP="release/$VERSION/Chita-$VERSION-mac-universal.zip"
rm -f "$ZIP"
/usr/bin/ditto -c -k --sequesterRsrc --keepParent "$APP" "$ZIP"

echo "▶ publish $TAG → $REPO"
gh release create "$TAG" "$ZIP" --repo "$REPO" --title "Chita $VERSION" \
  --notes "${NOTES:-Chita $VERSION}" $DRAFT

echo "✓ released $TAG — remember to commit the version bump in apps/desktop/package.json"
