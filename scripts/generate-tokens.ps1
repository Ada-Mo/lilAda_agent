$ErrorActionPreference = "Stop"

function New-Token {
    $bytes = [byte[]]::new(32)
    [System.Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
    return [Convert]::ToHexString($bytes).ToLowerInvariant()
}

$aiFlowToken = New-Token
$agentToken = New-Token

Write-Host "AIFLOW_API_TOKEN=$aiFlowToken"
Write-Host "AGENT_TOKEN=$agentToken"
Write-Host ""
Write-Host "Use AIFLOW_API_TOKEN in ListenAI AIFlow Authorization: Bearer <token>."
Write-Host "Use AGENT_TOKEN in both gateway/.env and windows-agent/.env."
