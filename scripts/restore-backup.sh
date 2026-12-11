#!/usr/bin/env bash
#
# restore-backup.sh — replace the production database with a dump made by the
# `backup` service of docker-compose.prod.yml. Run from the repository root
# on the server:
#
#   bash scripts/restore-backup.sh backups/chita-20270101-030000.sql.gz
#
# The API is stopped while the database is replaced. The current database is
# dumped to backups/before-restore-<time>.sql.gz first, so a wrong restore
# can be undone with the same script. Add --yes to skip the question.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FILE="${1:?usage: restore-backup.sh <backups/chita-....sql.gz> [--yes]}"
YES="${2:-}"

[ -f "$FILE" ] || { echo "No such file: $FILE" >&2; exit 1; }
gunzip -t "$FILE" || { echo "$FILE is not a valid gzip file" >&2; exit 1; }
gunzip -c "$FILE" | grep -q "PostgreSQL database dump" || { echo "$FILE does not look like a database dump" >&2; exit 1; }

dc() { docker compose -f "$ROOT/docker-compose.prod.yml" "$@"; }

if [ "$YES" != "--yes" ]; then
  echo "This replaces the whole database with $FILE."
  read -r -p 'Type "restore" to continue: ' answer
  [ "$answer" = "restore" ] || { echo "Cancelled."; exit 1; }
fi

echo "─── Stopping the API ───"
dc stop backend

echo "─── Saving the current database ───"
safety="before-restore-$(date +%Y%m%d-%H%M%S).sql.gz"
dc exec -T backup sh -c "pg_dump -h postgres -U chita chita | gzip > /backups/$safety.tmp && mv /backups/$safety.tmp /backups/$safety"
echo "• backups/$safety"

echo "─── Restoring ───"
dc exec -T -e PGOPTIONS=--client-min-messages=warning postgres psql -U chita -d chita -v ON_ERROR_STOP=1 -q \
  -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"
gunzip -c "$FILE" | dc exec -T postgres psql -U chita -d chita -v ON_ERROR_STOP=1 -q >/dev/null

echo "─── Starting the API ───"
# `up` also runs pending migrations, in case the dump is from an older version.
dc up -d --wait backend
echo "✓ Restored $FILE"
