# Exercise the exact PowerShell block from the Windows guide in a scratch
# directory. Keep this driver ASCII for Windows PowerShell 5.1.
[CmdletBinding()]
param([switch] $UseReleaseSums)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$dist = Join-Path $root 'dist'
$version = ([IO.File]::ReadAllText((Join-Path $root 'plugin/plugin.json')) | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Unexpected version' }
$doc = [IO.File]::ReadAllText((Join-Path $root 'docs/cookbook/windows-preview.md')).Replace("`r`n","`n")
$blocks = [regex]::Matches($doc, '(?ms)^\x60{3}powershell\n(.+?)\n\x60{3}$')
if ($blocks.Count -ne 1) { throw 'Expected one PowerShell code block' }
$source = $blocks[0].Groups[1].Value
$sha = [Security.Cryptography.SHA256]::Create()
try {
    $digest = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($source))).Replace('-','')
} finally { $sha.Dispose() }
if ($digest -ne '7f10fa4ba6d1cddb808fc924984f4e8b33fd8cd0eb8be1745d05d0528b4836d3') {
    throw 'Review the updated guide before running it'
}
$example = [scriptblock]::Create($source)
$messages = [regex]::Matches($source,"throw '([^']+)'")
if ($messages.Count -ne 5) { throw 'Unexpected guide errors' }
$archives = @(
    @{ Name = "conversation-recap-windows-v$version.zip"; Folder = "ThreadWarp-Windows-$version" }
    @{ Name = "conversation-recap-windows-portable-x64-v$version.zip"; Folder = "ThreadWarp-Reader-x64-$version" }
)
$lines = foreach ($entry in $archives) {
    $zip = Join-Path $dist $entry.Name
    $hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $($entry.Name)"
}
if ($UseReleaseSums) { $lines = [IO.File]::ReadAllLines((Join-Path $dist 'SHA256SUMS')) }
function Expect-Rejected([string] $Case, [int] $Reason) {
    try { $null = & $example } catch {
        if ($_.Exception.Message -cne $messages[$Reason].Groups[1].Value) { throw }
        return
    }
    throw "The example failed to reject $Case"
}
$work = Join-Path ([IO.Path]::GetTempPath()) ('tw-doc-' + [Guid]::NewGuid().ToString('N'))
$null = [IO.Directory]::CreateDirectory($work)
try {
    foreach ($entry in $archives) {
        $folder = Join-Path $work ($entry.Folder + ' [' + [char]0x8BFB + '] & 100% !')
        $null = [IO.Directory]::CreateDirectory($folder)
        $target = Join-Path $folder $entry.Folder
        $sum = Join-Path $folder 'SHA256SUMS'
        $copy = Join-Path $folder $entry.Name
        [IO.File]::Copy((Join-Path $dist $entry.Name),$copy)
        Push-Location -LiteralPath $folder
        try {
            Expect-Rejected 'missing checksum manifest' 2
            [IO.File]::WriteAllText($sum,('0' * 64 + '  ' + $entry.Name))
            Expect-Rejected 'incorrect checksum' 3
            [IO.File]::WriteAllLines($sum,[string[]]($lines + $lines))
            Expect-Rejected 'duplicate entries' 3
            [IO.File]::WriteAllLines($sum,[string[]]$lines)
            $other = Join-Path $folder 'conversation-recap-windows-other.zip'
            [IO.File]::Move($copy,$other)
            Expect-Rejected 'renamed download' 1
            [IO.File]::Copy($other,$copy)
            Expect-Rejected 'multiple downloads' 0
            [IO.File]::Delete($other)
            if (Test-Path -LiteralPath $target) { throw 'Rejected download left output' }
            $result = & $example
            if ($result.FullName -ne $target -or !(Test-Path -LiteralPath (Join-Path $target 'Preview.cmd'))) {
                throw 'Incomplete extraction'
            }
            $sentinel = Join-Path $target 'Read.cmd'
            [IO.File]::WriteAllText($sentinel,'unchanged')
            Expect-Rejected 'existing destination' 4
            if ([IO.File]::ReadAllText($sentinel) -cne 'unchanged') { throw 'Existing output overwritten' }
        } finally { Pop-Location }
    }
    [ordered]@{guideExtractions=2; rejected=12; releaseSums=[bool]$UseReleaseSums; shell=$PSVersionTable.PSVersion.ToString()} | ConvertTo-Json -Compress
} finally { [IO.Directory]::Delete($work,$true) }
