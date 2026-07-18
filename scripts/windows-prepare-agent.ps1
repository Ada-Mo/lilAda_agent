$ErrorActionPreference = "Stop"

$projectRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$agentDir = Join-Path $projectRoot "windows-agent"
$envPath = Join-Path $agentDir ".env"

if (-not (Test-Path $agentDir)) {
    throw "Cannot find windows-agent directory."
}

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    throw "npm is not available. Install Node.js for Windows first."
}

Push-Location $agentDir
try {
    if (-not (Test-Path $envPath)) {
        Copy-Item ".env.example" ".env"
        Write-Host "Created windows-agent\.env from .env.example."
        Write-Host "Edit AGENT_TOKEN before starting the agent."
    } else {
        Write-Host "windows-agent\.env already exists. Keeping it."
    }

    npm install
    node --check agent.js

    if (Get-Command claude -ErrorAction SilentlyContinue) {
        Write-Host "Claude CLI detected:"
        claude --version
    } else {
        Write-Host "Claude CLI was not found in PATH. Set CLAUDE_COMMAND in windows-agent\.env if needed."
    }
} finally {
    Pop-Location
}
