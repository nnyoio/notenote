param([switch]$Production)
$schoolpassFileName = if ($Production) { '../.env.production.admin-password' } else { '../.dev.admin-password' }
$schoolpassPasswordFile = Join-Path $PSScriptRoot $schoolpassFileName
if (-not (Test-Path -LiteralPath $schoolpassPasswordFile)) {
  throw 'No Windows-encrypted local administrator password was found.'
}
$schoolpassSecurePassword = Get-Content -Raw -LiteralPath $schoolpassPasswordFile | ConvertTo-SecureString
$schoolpassCredential = [PSCredential]::new('schoolpass-local-admin', $schoolpassSecurePassword)
Set-Clipboard -Value $schoolpassCredential.GetNetworkCredential().Password
Write-Host 'Local administrator password copied. Paste it into the Schoolpass administrator login.'
