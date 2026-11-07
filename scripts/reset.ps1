<#
.SYNOPSIS
  Reset TrustBench from the command line (same as the "Reset lab" button).

.PARAMETER Factory
  Also delete connections, generated certificates, the RBAC policy and the SCIM token, then
  re-create defaults from .env and the Entra bootstrap output.

.PARAMETER Hard
  Delete ALL lab containers and volumes (docker compose down -v) and rebuild from scratch.
  Entra objects in your tenant are not touched. Remove them first in the UI: header Reset ->
  "Everything, including Entra" (connect an admin on the Entra ID admin page), or Entra ID admin -> Set up -> Delete everything.

.EXAMPLE
  .\scripts\reset.ps1
  .\scripts\reset.ps1 -Factory
  .\scripts\reset.ps1 -Hard
#>
param([switch]$Factory, [switch]$Hard)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

$port = 8443
if (Test-Path .env) {
  $line = Get-Content .env | Where-Object { $_ -match '^\s*LAB_PORT\s*=' } | Select-Object -First 1
  if ($line) { $port = ($line -split '=', 2)[1].Trim() }
}

if ($Hard) {
  Write-Host 'This removes every lab container AND volume: sessions, trace, connections, certificates,'
  Write-Host 'SCIM data, the Kerberos realm, the Caddy CA and the bootstrap output.'
  if ((Read-Host 'Type HARD to continue') -ne 'HARD') { Write-Host 'Aborted.'; exit 1 }
  docker compose --profile test --profile tunnel down -v --remove-orphans
  docker compose up -d --build
  Write-Host "Rebuilt. Open https://localhost:$port (re-run scripts\trust-ca.ps1: the CA was re-created)."
  exit 0
}

$mode = if ($Factory) { 'factory' } else { 'lab' }
$body = @{ mode = $mode } | ConvertTo-Json
$r = Invoke-RestMethod -Method Post -Uri "https://localhost:$port/api/admin/reset" -Body $body -ContentType 'application/json' -SkipCertificateCheck
Write-Host "$($r.mode) reset complete:"
$r.cleared.PSObject.Properties | ForEach-Object { Write-Host "  - $($_.Value)" }
Write-Host "  - Kerberos: $($r.kerberos)"
Write-Host 'Note: this does not end your Entra/Keycloak browser session. Use the UI reset with "Also sign out of the identity provider" for that.'
