#!/usr/bin/env bash
# Consistent logical backup of the ScaleOn OS database (custom format, restorable with pg_restore).
# Usage: DATABASE_URL=postgresql://... scripts/backup-db.sh [output-file]
set -euo pipefail

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "DATABASE_URL is required" >&2
  exit 1
fi

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
output="${1:-backups/scaleon-os-${timestamp}.dump}"
mkdir -p "$(dirname "${output}")"

pg_dump --format=custom --no-owner --no-privileges --file="${output}" "${DATABASE_URL}"
echo "Backup written to ${output}"
