#!/usr/bin/env bash
set -euo pipefail
if [[ -z ${1:-} ]]; then printf 'Uso: %s usuario@host\n' "$0" >&2; exit 2; fi
remote="$1"
archive=$(mktemp)
trap 'rm -f "$archive"' EXIT
cd "$(dirname "$0")/../.."
test -s web/dist/index.html
tar -czf "$archive" package.json package-lock.json backend simulator web/dist deploy/rocky
scp "$archive" "$remote:smartaccess-release.tar.gz"
