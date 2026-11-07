<#
.SYNOPSIS
  Trust the SSO Lab's local HTTPS certificate authority (Caddy "tls internal") for the current user.

.DESCRIPTION
  The lab serves https://localhost:8443 with a certificate issued by a CA that Caddy created inside
  the proxy container. This script copies that CA's root certificate out of the container to
  .\caddy-root.crt, shows its details, and - only after you confirm - imports it into
  Cert:\CurrentUser\Root. Windows shows its own security prompt as well.

  Undo: run this script with -Remove, or delete "Caddy Local Authority" from certmgr.msc
  (Trusted Root Certification Authorities). Firefox uses its own store; accept the warning there,
  or import caddy-root.crt under Settings > Certificates.

.EXAMPLE
  .\scripts\trust-ca.ps1
  .\scripts\trust-ca.ps1 -Remove
#>
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

if ($Remove) {
  $certs = Get-ChildItem Cert:\CurrentUser\Root | Where-Object { $_.Subject -like '*Caddy Local Authority*' }
  if (-not $certs) { Write-Host 'No Caddy Local Authority certificate found in CurrentUser\Root.'; exit 0 }
  $certs | Format-Table Subject, Thumbprint, NotAfter
  if ((Read-Host 'Remove these certificates? (y/N)') -ne 'y') { Write-Host 'Nothing changed.'; exit 0 }
  $certs | Remove-Item
  Write-Host 'Removed.'
  exit 0
}

Write-Host 'Copying the root certificate out of the proxy container...'
docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt ./caddy-root.crt | Out-Null
if (-not (Test-Path ./caddy-root.crt)) { throw 'Could not copy the certificate. Is the stack running? (docker compose up -d)' }

$cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new((Resolve-Path ./caddy-root.crt).Path)
Write-Host ''
Write-Host "Subject    : $($cert.Subject)"
Write-Host "Thumbprint : $($cert.Thumbprint)"
Write-Host "Valid until: $($cert.NotAfter)"
Write-Host ''
Write-Host 'Trusting this root lets your browser accept https://localhost:8443 without a warning.'
Write-Host 'Its private key never leaves the lab container; anyone with that key could issue certificates you would trust.'
if ((Read-Host 'Import into Cert:\CurrentUser\Root? (y/N)') -ne 'y') { Write-Host 'Nothing changed. You can still accept the browser warning instead.'; exit 0 }

Import-Certificate -FilePath ./caddy-root.crt -CertStoreLocation Cert:\CurrentUser\Root | Out-Null
Write-Host 'Done. Restart the browser and open https://localhost:8443'
