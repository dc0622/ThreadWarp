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
if ($digest -ne '2336fdeb5d0db574ea04f03414298028718ba2bdc7ca761da8df4778c634f785') {
    throw 'Review the updated guide before running it'
}
$example = [scriptblock]::Create($source)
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
function Expect-Rejected([string] $Case) {
    try { $null = & $example } catch { return }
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
            Expect-Rejected 'missing checksum manifest'
            [IO.File]::WriteAllText($sum,('0' * 64 + '  ' + $entry.Name))
            Expect-Rejected 'incorrect checksum'
            [IO.File]::WriteAllLines($sum,[string[]]($lines + $lines))
            Expect-Rejected 'duplicate entries'
            [IO.File]::WriteAllLines($sum,[string[]]$lines)
            $other = Join-Path $folder 'conversation-recap-windows-other.zip'
            [IO.File]::Move($copy,$other)
            Expect-Rejected 'renamed download'
            [IO.File]::Copy($other,$copy)
            Expect-Rejected 'multiple downloads'
            [IO.File]::Delete($other)
            if (Test-Path -LiteralPath $target) { throw 'Rejected download left output' }
            $result = & $example
            if ($result.FullName -ne $target -or !(Test-Path -LiteralPath (Join-Path $target 'Preview.cmd'))) {
                throw 'Incomplete extraction'
            }
            $sentinel = Join-Path $target 'Read.cmd'
            [IO.File]::WriteAllText($sentinel,'unchanged')
            Expect-Rejected 'existing destination'
            if ([IO.File]::ReadAllText($sentinel) -cne 'unchanged') { throw 'Existing output overwritten' }
        } finally { Pop-Location }
    }
    [ordered]@{guideExtractions=2; rejected=12; releaseSums=[bool]$UseReleaseSums; shell=$PSVersionTable.PSVersion.ToString()} | ConvertTo-Json -Compress
} finally { [IO.Directory]::Delete($work,$true) }
