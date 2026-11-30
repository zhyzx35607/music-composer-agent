param(
    [string]$SoundFontPath = ''
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Python = Join-Path $env:TEMP 'music-composer-agent-venv\Scripts\python.exe'


if ($SoundFontPath) {
    $env:MUSIC_PLATFORM_PIPELINE_SOUNDFONT_PATH = [System.IO.Path]::GetFullPath($SoundFontPath)
}
$env:MUSIC_PLATFORM_PIPELINE_PYTHON = [System.IO.Path]::GetFullPath($Python)
if ([string]::IsNullOrWhiteSpace($env:MUSIC_API_BASE_URL)) {
    $env:MUSIC_API_BASE_URL = 'https://api.openai.com/v1'
}
if ([string]::IsNullOrWhiteSpace($env:MUSIC_MODEL)) {
    $env:MUSIC_MODEL = 'gpt-5.5'
}

Push-Location (Join-Path $Root 'backend')
try {
    mvn.cmd spring-boot:run
} finally {
    Pop-Location
}

