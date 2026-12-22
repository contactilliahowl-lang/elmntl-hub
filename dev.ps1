# Builds what is in this folder and opens it as "ELMNTL Hub DEV": http://localhost:4601
# It works on a copy of the studio in dev\data. The real Hub, its data and the team are not touched.
#   .\dev.ps1          keeps the dev copy as you left it
#   .\dev.ps1 -Fresh   takes a new copy of the studio as it is now
param([switch]$Fresh)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
& (Join-Path $root 'build-exe.ps1')

$dev = Join-Path $root 'dev'
$exe = Join-Path $dev 'ELMNTL Hub DEV.exe'
$data = Join-Path $dev 'data'
New-Item -ItemType Directory -Force $data | Out-Null

# Ask the dev build that runs to finish, then wait until its file is free.
if (Test-Path $exe) {
    Start-Process $exe -ArgumentList '--quit' -Wait
    for ($i = 0; $i -lt 40; $i++) {
        try { Remove-Item $exe -ErrorAction Stop; break } catch { Start-Sleep -Milliseconds 500 }
    }
    if (Test-Path $exe) { throw 'The dev build is still running. Quit it and try again.' }
}

$db = Join-Path $data 'studio.db'
if ($Fresh -or -not (Test-Path $db)) {
    $real = Join-Path $root 'data\studio.db'
    if (Test-Path $real) {
        Remove-Item "$db*" -ErrorAction SilentlyContinue
        # Only reads the real one, also while the Hub runs.
        & node --no-warnings (Join-Path $root 'panel\copy-db.mjs') $real $db
        if ($LASTEXITCODE -ne 0) { throw 'Could not copy the studio.' }
        Write-Output 'Took a new copy of the studio (without uploaded files).'
    }
}
Copy-Item (Join-Path $root 'dist\ELMNTL-Hub-Server.exe') $exe
Start-Process $exe
Write-Output 'ELMNTL Hub DEV is open.'
