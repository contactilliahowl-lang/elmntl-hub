# Publishes a new version. Every running Hub shows "Update to V..." within 10 minutes.
#   .\release.ps1 -Version 1.2.1 -Notes "What changed, in a sentence or two"
# A big update (1.38 -> 1.39, or one that changes how things are stored) is first tried on a copy of the studio: see check-update.mjs.
#   -Check          tries a small one too
#   -NumbersChange  the update is meant to change numbers that are already there. Look at the list that check-update.mjs gives first.
param([Parameter(Mandatory = $true)][string]$Version, [Parameter(Mandatory = $true)][string]$Notes, [switch]$Check, [switch]$NumbersChange)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
Set-Location $root
$repo = 'contactilliahowl-lang/elmntl-hub'
if ($Version -notmatch '^\d{1,5}\.\d{1,5}\.\d{1,5}$') { throw 'The version must look like 1.2.1' }

# (git and gh write progress where PowerShell expects errors, so check their exit codes instead.)
function Invoke-Tool([string]$what, [scriptblock]$run) {
    $ErrorActionPreference = 'Continue'
    & $run
    if ($LASTEXITCODE -ne 0) { throw "$what failed" }
}

$tags = Invoke-Tool 'Asking GitHub' { gh release list --repo $repo --limit 100 --json tagName --jq '.[].tagName' }
foreach ($t in $tags) {
    if ($t -match '^v(\d+\.\d+\.\d+)$' -and [version]$Matches[1] -ge [version]$Version) { throw "$t is already out: pick a higher version." }
}
Invoke-Tool 'The tests' { node --test --test-reporter=dot }

$last = Invoke-Tool 'Finding the last version' { git describe --tags --abbrev=0 --match 'v*' }
$old = [version]$last.Substring(1)
$new = [version]$Version
Invoke-Tool 'Looking at what changed' { git diff --name-only $last -- server/db.js } | Set-Variable stored
if ($Check -or $stored -or $new.Major -ne $old.Major -or $new.Minor -ne $old.Minor) {
    Write-Output 'A big update: trying it on a copy of the studio.'
    $more = @(); if ($NumbersChange) { $more = @('--changes-ok') }
    Invoke-Tool 'Trying it on a copy of the studio' { node --no-warnings check-update.mjs --from $last @more }
} else { Write-Output 'A small update: not tried on a copy of the studio.' }

$toml = Join-Path $root 'panel\Cargo.toml'
$text = [IO.File]::ReadAllText($toml)
[IO.File]::WriteAllText($toml, ([regex]'(?m)^version = "[^"]*"').Replace($text, "version = `"$Version`"", 1))
& (Join-Path $root 'build-exe.ps1')

$exe = Join-Path $root 'dist\ELMNTL-Hub-Server.exe'
$notesFile = Join-Path $root 'dist\notes.txt'
[IO.File]::WriteAllText($notesFile, $Notes)
Invoke-Tool 'Signing' { node panel\sign.mjs $Version $exe $notesFile }

Invoke-Tool 'git add' { git add -A }
Invoke-Tool 'git commit' { git commit --allow-empty -q -m "Release v$Version" }
Invoke-Tool 'git tag' { git tag "v$Version" }
Invoke-Tool 'git push' { git push -q origin HEAD "v$Version" }
Invoke-Tool 'Making the release' {
    gh release create "v$Version" $exe (Join-Path $root 'dist\update.json') --repo $repo --title "ELMNTL Hub $Version" --notes-file $notesFile
}
Write-Output "V$Version is out."
