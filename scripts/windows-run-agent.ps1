$ErrorActionPreference = "Stop"

$projectRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$agentDir = Join-Path $projectRoot "windows-agent"
$envPath = Join-Path $agentDir ".env"
$logsDir = Join-Path $agentDir "logs"
$stdoutLog = Join-Path $logsDir "scheduled-agent.out.log"
$stderrLog = Join-Path $logsDir "scheduled-agent.err.log"

if (-not (Test-Path $envPath)) {
    throw "Missing windows-agent\.env. Run scripts\windows-prepare-agent.ps1 first, then edit AGENT_TOKEN."
}

New-Item -ItemType Directory -Force -Path $logsDir | Out-Null
$nodeCommand = (Get-Command node.exe -ErrorAction Stop).Source
$startedAt = Get-Date -Format "yyyy-MM-ddTHH:mm:ssK"
Add-Content -LiteralPath $stdoutLog -Value "[launcher] starting at $startedAt"

Push-Location $agentDir
try {
    & $nodeCommand "agent.js" 1>> $stdoutLog 2>> $stderrLog
    $exitCode = $LASTEXITCODE
    $finishedAt = Get-Date -Format "yyyy-MM-ddTHH:mm:ssK"
    Add-Content -LiteralPath $stdoutLog -Value "[launcher] exited at $finishedAt with code $exitCode"
    exit $exitCode
} finally {
    Pop-Location
}
