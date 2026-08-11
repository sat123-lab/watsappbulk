# Windows wrapper — delegates to the cross-platform Node migration runner.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
  node scripts/apply-migrations.mjs
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node scripts/verify-schema.mjs
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
