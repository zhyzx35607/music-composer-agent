$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Python = if ($env:VIRTUAL_ENV) { Join-Path $env:VIRTUAL_ENV 'Scripts\python.exe' } else { Join-Path $env:TEMP 'music-composer-agent-venv\Scripts\python.exe' }

if (-not (Test-Path -LiteralPath $Python)) {
    throw 'Run .\setup.ps1 first.'
}

Push-Location $Root
try {
    & $Python -m pytest agent
    ruff check agent
} finally {
    Pop-Location
}

Push-Location (Join-Path $Root 'backend')
try {
    mvn test
} finally {
    Pop-Location
}

Push-Location (Join-Path $Root 'frontend')
try {
    if (-not (Test-Path -LiteralPath 'node_modules')) {
        & npm.cmd ci
    }
    & npm.cmd test
    & npm.cmd run build
} finally {
    Pop-Location
}

Write-Host 'All source checks passed.' -ForegroundColor Green

