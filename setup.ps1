$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Venv = Join-Path $env:TEMP 'music-composer-agent-venv'
$VenvPython = Join-Path $Venv 'Scripts\python.exe'

function Require-Command([string]$Name, [string]$Hint) {
    if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
        throw "$Name was not found. $Hint"
    }
}

Require-Command 'java' 'Install Java 17 or newer and add it to PATH.'
Require-Command 'node' 'Install Node.js 22.12 or newer.'
Require-Command 'npm.cmd' 'Install npm with Node.js.'
Require-Command 'mvn.cmd' 'Install Maven 3.9 or newer and add it to PATH.'

if (-not (Test-Path -LiteralPath $VenvPython)) {
    if (Get-Command 'py.exe' -ErrorAction SilentlyContinue) {
        & py.exe -3 -m venv $Venv
    } elseif (Get-Command 'python.exe' -ErrorAction SilentlyContinue) {
        & python.exe -m venv $Venv
    } else {
        throw 'Python 3.12 or newer was not found.'
    }
}

& $VenvPython -m pip install -r (Join-Path $Root 'agent\requirements-dev.txt')

Push-Location (Join-Path $Root 'frontend')
try {
    & npm.cmd ci
} finally {
    Pop-Location
}


$DefaultSoundFont = Join-Path $Root 'agent\soundfonts\FluidR3_GM.sf2'
if (Test-Path -LiteralPath $DefaultSoundFont) {
    Write-Host "SoundFont found: $DefaultSoundFont" -ForegroundColor Green
} else {
    Write-Warning "SoundFont is not included. Put a GM .sf2 at $DefaultSoundFont or pass -SoundFontPath to start.ps1."
}

Write-Host 'Setup completed.' -ForegroundColor Green

