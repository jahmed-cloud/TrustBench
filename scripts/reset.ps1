<#
.SYNOPSIS
  Reset TrustBench from the command line (same as the header "Reset" button).

.PARAMETER Factory
  Also delete connections, generated certificates, the RBAC policy and the SCIM token, then
  re-create defaults from .env and the Entra bootstrap output.

.PARAMETER Everything
  "Everything, including Entra": delete every app tagged trustbench and every tb- test user in
  your tenant, then factory-reset the lab. Needs an Entra admin signed in to TrustBench
  (Entra ID admin page). Asks you to type the tenant ID before it deletes anything.

.PARAMETER KeepInRecycleBin
  With -Everything: leave the deleted apps and users in the 30-day recycle bin instead of
  deleting them permanently. A rebuild then fails until they are purged (identifier URIs stay reserved).

.PARAMETER Rebuild
  With -Everything: run the one-button setup again afterwards (new apps, new IDs).

.PARAMETER TestUsers
  With -Rebuild: create the tb- test users again.

.PARAMETER SignOutAdmin
  With -Everything: sign the Entra admin out of TrustBench at the end.

.PARAMETER Hard
  Delete ALL lab containers and volumes (docker compose down -v) and rebuild from scratch.
  Entra objects in your tenant are not touched. Remove them first with -Everything.

.EXAMPLE
  .\scripts\reset.ps1
  .\scripts\reset.ps1 -Factory
  .\scripts\reset.ps1 -Everything
  .\scripts\reset.ps1 -Everything -Rebuild -TestUsers
  .\scripts\reset.ps1 -Hard
#>
param(
  [switch]$Factory,
  [switch]$Everything,
  [switch]$KeepInRecycleBin,
  [switch]$Rebuild,
  [switch]$TestUsers,
  [switch]$SignOutAdmin,
  [switch]$Hard
)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

$port = 8443
if (Test-Path .env) {
  $line = Get-Content .env | Where-Object { $_ -match '^\s*LAB_PORT\s*=' } | Select-Object -First 1
  if ($line) { $port = ($line -split '=', 2)[1].Trim() }
}
$base = "https://localhost:$port"

function Invoke-Lab([string]$Method, [string]$Path, $Body) {
  $req = @{ Method = $Method; Uri = "$base$Path"; SkipCertificateCheck = $true }
  if ($null -ne $Body) { $req.Body = ($Body | ConvertTo-Json -Depth 5); $req.ContentType = 'application/json' }
  try {
    Invoke-RestMethod @req
  } catch {
    $msg = $_.ErrorDetails.Message
    try { $msg = ($msg | ConvertFrom-Json).error } catch { }
    if (-not $msg) { $msg = $_.Exception.Message }
    Write-Host "TrustBench refused: $msg" -ForegroundColor Red
    exit 1
  }
}

if ($Hard) {
  Write-Host 'This removes every lab container AND volume: sessions, trace, connections, certificates,'
  Write-Host 'SCIM data, the Kerberos realm, the Caddy CA and the bootstrap output.'
  Write-Host 'Entra objects in your tenant are NOT deleted (use -Everything first for that).'
  if ((Read-Host 'Type HARD to continue') -ne 'HARD') { Write-Host 'Aborted.'; exit 1 }
  docker compose --profile test --profile tunnel down -v --remove-orphans
  docker compose up -d --build
  Write-Host "Rebuilt. Open $base (re-run scripts\trust-ca.ps1: the CA was re-created)."
  exit 0
}

if ($Everything) {
  $status = Invoke-Lab Get '/api/entra-admin/status' $null
  if (-not $status.admin.signedIn) {
    Write-Host "No Entra admin is signed in. Open $base/entra, connect an admin, then run this again." -ForegroundColor Yellow
    exit 1
  }
  if ($status.job -and $status.job.state -eq 'running') {
    Write-Host "Another Entra job is running ($($status.job.kind)). Wait for it to finish." -ForegroundColor Yellow
    exit 1
  }
  $tenant = $status.admin.tenantId
  Write-Host "Signed in as $($status.admin.upn) in tenant $tenant."
  Write-Host 'This deletes, in that tenant:'
  Write-Host '  - every app registration and enterprise app tagged "trustbench"'
  Write-Host '  - every tb- test user marked "TrustBench lab" (including the JML user)'
  Write-Host ('  - ' + $(if ($KeepInRecycleBin) { 'they stay in the recycle bin for 30 days' } else { 'permanently (skips the 30-day recycle bin)' }))
  Write-Host 'then factory-resets the lab. Nothing else in the tenant is changed.'
  if ($Rebuild) { Write-Host "Afterwards it sets everything up again$(if ($TestUsers) { ', with test users' })." }
  if ((Read-Host 'Type the tenant ID to continue') -ne $tenant) { Write-Host 'Aborted.'; exit 1 }

  $r = Invoke-Lab Post '/api/admin/reset' @{ mode = 'everything'; permanent = -not $KeepInRecycleBin; rebuild = [bool]$Rebuild; testUsers = [bool]$TestUsers; signOutAdmin = [bool]$SignOutAdmin }
  $seen = @{}
  do {
    Start-Sleep -Seconds 2
    $job = (Invoke-Lab Get '/api/entra-admin/job' $null).job
    if (-not $job -or $job.id -ne $r.job.id) { Write-Host 'The job is gone (the server restarted?). Check the Entra ID admin page.' -ForegroundColor Yellow; exit 1 }
    foreach ($s in $job.steps) {
      $key = "$($s.id)=$($s.status)"
      if ($s.status -in 'pending', 'running' -or $seen.ContainsKey($key)) { continue }
      $seen[$key] = $true
      $color = switch ($s.status) { 'done' { 'Green' } 'warning' { 'Yellow' } 'failed' { 'Red' } default { 'DarkGray' } }
      Write-Host ("  [{0,-7}] {1}{2}" -f $s.status, $s.label, $(if ($s.detail) { ": $($s.detail)" })) -ForegroundColor $color
    }
  } while ($job.state -eq 'running')

  if ($job.state -ne 'done') { Write-Host "Failed: $($job.error)" -ForegroundColor Red; exit 1 }
  Write-Host 'Everything reset.' -ForegroundColor Green
  Write-Host 'Note: this does not end your Entra or Keycloak browser session. Use the UI reset with "Also sign out of the identity provider" for that.'
  exit 0
}

$mode = if ($Factory) { 'factory' } else { 'lab' }
$r = Invoke-Lab Post '/api/admin/reset' @{ mode = $mode }
Write-Host "$($r.mode) reset complete:"
$r.cleared.PSObject.Properties | ForEach-Object { Write-Host "  - $($_.Value)" }
Write-Host "  - Kerberos: $($r.kerberos)"
Write-Host 'Note: this does not end your Entra/Keycloak browser session. Use the UI reset with "Also sign out of the identity provider" for that.'
