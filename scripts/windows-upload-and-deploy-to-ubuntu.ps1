$ErrorActionPreference = "Stop"

$projectRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$workspaceRoot = Split-Path $projectRoot -Parent
$outputsDir = Join-Path $workspaceRoot "outputs"
$zip = Get-ChildItem -LiteralPath $outputsDir -Filter "AdaClaude-Gateway-phase1-*.zip" |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1

if (-not $zip) {
    throw "Cannot find AdaClaude-Gateway phase1 zip in $outputsDir"
}

$knownHosts = Join-Path $env:TEMP "adaclaude_known_hosts"
$remoteHost = "ubuntu@101.33.32.79"
$remoteZip = $zip.Name

Write-Host ""
Write-Host "AdaClaude Gateway deployment helper"
Write-Host "Local zip: $($zip.FullName)"
Write-Host "Remote:    $remoteHost"
Write-Host ""
Write-Host "When you see a password prompt, type the Ubuntu SSH password and press Enter."
Write-Host "The password will not be displayed while typing."
Write-Host ""

Write-Host "[1/2] Uploading package..."
$scpArgs = @(
    "-o", "UserKnownHostsFile=$knownHosts",
    "-o", "StrictHostKeyChecking=accept-new",
    $zip.FullName,
    "${remoteHost}:~/"
)
& scp @scpArgs
if ($LASTEXITCODE -ne 0) {
    throw "scp upload failed with exit code $LASTEXITCODE"
}

Write-Host ""
Write-Host "[2/2] Running remote installer..."
Write-Host "You may be asked for the SSH password again. Certbot may also ask for email/TOS confirmation."

$remoteCommand = "set -e; cd ~; " +
    "echo '[remote] ensuring unzip'; " +
    "if ! command -v unzip >/dev/null 2>&1; then sudo apt-get update && sudo apt-get install -y unzip; fi; " +
    "echo '[remote] unpacking $remoteZip'; " +
    "unzip -n '$remoteZip'; " +
    "cd AdaClaude-Gateway; " +
    "echo '[remote] installing gateway'; " +
    "bash scripts/ubuntu-install-gateway.sh; " +
    "echo '[remote] installing nginx/https'; " +
    "bash scripts/ubuntu-install-nginx-https.sh; " +
    "echo '[remote] deployment finished'; " +
    "curl -sS http://127.0.0.1:3000/health || true; " +
    "echo ''; echo 'Now save the AIFLOW_API_TOKEN and AGENT_TOKEN printed above.'"

$sshArgs = @(
    "-t",
    "-o", "UserKnownHostsFile=$knownHosts",
    "-o", "StrictHostKeyChecking=accept-new",
    $remoteHost,
    $remoteCommand
)
& ssh @sshArgs
if ($LASTEXITCODE -ne 0) {
    throw "remote install failed with exit code $LASTEXITCODE"
}

Write-Host ""
Write-Host "Done. Keep this window open until you have saved both tokens."
Read-Host "Press Enter to close"
