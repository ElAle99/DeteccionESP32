#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $EUID -eq 0 ]]
target=/opt/smartaccess/backend/src/index.ts
[[ -f "$target" && ! -L "$target" ]]
backup=$(mktemp /var/backups/smartaccess-index.XXXXXXXX)
cp -a "$target" "$backup"
patched=false
rollback() {
  local result=$?
  if (( result != 0 )) && $patched; then
    cp -a "$backup" "$target"
    restorecon "$target"
    systemctl restart smartaccess || true
  fi
  exit "$result"
}
trap rollback EXIT
patched=true
node --input-type=module - "$target" <<'JS'
import {readFileSync, writeFileSync} from 'node:fs'
const path=process.argv[2]
const source=readFileSync(path,'utf8')
const old=" app.use(helmet({contentSecurityPolicy:{directives:{'img-src':[\"'self'\",'data:','blob:']}}}))"
const replacement=` const images=["'self'",'data:','blob:']
 const secureHeaders=helmet({contentSecurityPolicy:{directives:{'img-src':images}}})
 const lanHeaders=helmet({strictTransportSecurity:false,contentSecurityPolicy:{directives:{
  'img-src':images,upgradeInsecureRequests:null
 }}})
 app.use((req,res,next)=>(req.secure?secureHeaders:lanHeaders)(req,res,next))`
if(source.includes(replacement))process.exit(0)
if(source.split(old).length!==2)throw Error('La version instalada es distinta; no se modifico el archivo.')
writeFileSync(path,source.replace(old,replacement))
JS
restorecon "$target"
systemctl restart smartaccess
base=http://172.16.1.203:3001
for attempt in {1..10}; do
  if curl -fsS --max-time 2 "$base/api/salud"; then break; fi
  sleep 1
done
headers=$(curl -fsSI --max-time 4 "$base/")
if grep -qi upgrade-insecure-requests <<< "$headers"; then exit 1; fi
asset=$(curl -fsS --max-time 4 "$base/" | sed -n 's/.*src="\([^"]*\.js\)".*/\1/p' | head -n1)
[[ "$asset" == /assets/* ]]
curl -fsS --max-time 4 "$base$asset" >/dev/null
systemctl is-active smartaccess
printf 'Panel HTTP y JavaScript verificados. Copia del archivo anterior: %s\n' "$backup"
