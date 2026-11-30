$ErrorActionPreference='Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    node --env-file=.env vision/start-worker.mjs
    if($LASTEXITCODE){exit $LASTEXITCODE}
} finally { Pop-Location }
