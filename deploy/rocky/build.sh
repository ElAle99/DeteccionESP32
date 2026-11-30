#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
npm ci --no-audit --no-fund
npm run web:build
test -s web/dist/index.html
printf 'Artefactos preparados. Usa el procedimiento documentado de compatibilidad y despliegue.\n'
