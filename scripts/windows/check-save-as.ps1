# Optional diagnostic on a disposable GitHub Windows runner. Chrome for Testing
# must be downloaded and checked in the separate preparation step.
[CmdletBinding()]
param(
    [string] $Kit,
    [string] $ChromeZip,
    [switch] $InspectOnly
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (!$InspectOnly -and (!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or
    $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or !$env:RUNNER_TEMP -or
    $env:RUNNER_OS -cne 'Windows' -or $env:RUNNER_ARCH -cne 'X64' -or
    [Runtime.InteropServices.RuntimeInformation]::ProcessArchitecture -ne 'X64')) {
    throw 'This diagnostic is limited to GitHub-hosted Windows x64 runners.'
}

# No keyboard simulation, foreground switch, global window enumeration, title
# matching or clipboard. Only the current test browser and the executable's
# own CDP-reported processes can supply candidate threads. Match the proposed
# file name and both dialog controls before clicking either button.
$driver = @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public sealed class ThreadWarpSaveDialog {
    private readonly Process browser;
    private readonly string executable, target;
    private readonly DateTime started;
    private readonly int session;
    private const string suggested = "threadwarp-delta.md";
    private IntPtr pending;
    private uint pendingPid, pendingTid;
    private bool filled;
    public bool SuffixHidden { get; private set; }
    private string controls = "";
    public string Controls { get { return controls; } }
    private delegate bool Visit(IntPtr window, IntPtr unused);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool EnumThreadWindows(uint id, Visit callback, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, Visit callback, IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
    [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsChild(IntPtr parent, IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetClassName(IntPtr h, StringBuilder value, int size);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageTimeoutW")]
    static extern IntPtr ReadName(IntPtr h, uint message, IntPtr n, StringBuilder value,
                                  uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageTimeoutW")]
    static extern IntPtr SendRange(IntPtr h, uint message, IntPtr start, IntPtr end,
                                   uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageTimeoutW")]
    static extern IntPtr ReplaceText(IntPtr h, uint message, IntPtr n, string value,
                                 uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern bool PostMessage(IntPtr h, uint message, IntPtr w, IntPtr l);
    public ThreadWarpSaveDialog(Process process, string exe, string file) {
        browser = process;
        executable = exe;
        target = file;
        started = process.StartTime.ToUniversalTime();
        session = process.SessionId;
        if (!Match(process)) throw new InvalidOperationException("Unexpected browser executable.");
    }
    private bool Match(Process p) {
        return !p.HasExited && p.SessionId == session && p.StartTime.ToUniversalTime() >= started &&
            String.Equals(p.MainModule.FileName, executable, StringComparison.OrdinalIgnoreCase);
    }
    private static bool Own(IntPtr h, uint process, uint thread) {
        uint pid;
        return GetWindowThreadProcessId(h, out pid) == thread && pid == process;
    }
    private static string Class(IntPtr h) {
        var name = new StringBuilder(64);
        GetClassName(h, name, name.Capacity);
        return name.ToString();
    }
    // Only print fixed categories and control IDs, never dialog captions,
    // text from edits, file paths, process names, IDs or window handles.
    private static bool NameField(IntPtr h, IntPtr dialog, uint pid, uint tid, StringBuilder tree) {
        // The modern Shell uses Edit 1001 in the nested file-name combo.
        // 1001 alone is a generic control ID. Match the combo hierarchy as
        // well as the suggested file name and the dialog controls below.
        bool expected=false, combo=false, nested=false;
        for (int i=0; i<16 && h!=dialog && h!=IntPtr.Zero; i++,h=GetParent(h)) {
            if (!Own(h,pid,tid)) return false;
            int id = GetDlgCtrlID(h);
            if (i<7) tree.Append(i==0 ? " edit=" : "/").Append(id);
            if (i==0) nested=id==1001;
            if (i>0 && i<=4 && id!=0) nested=false;
            if (i>0 && (Class(h)=="ComboBox" || Class(h)=="ComboBoxEx32")) {
                combo=true;
                if (tree.Length<150) tree.Append("(combo)");
            }
            if (id == 1148 || id == 1152) expected=true;
        }
        return h==dialog && (expected || (nested && combo));
    }
    private string ProbeDialog(IntPtr dlg, uint pid, uint tid, bool cancel, StringBuilder tree) {
        IntPtr name = IntPtr.Zero, accept = IntPtr.Zero, reject = IntPtr.Zero;
        int fields=0, ok=0, back=0, own=0, others=0, hidden=0, direct=0, combos=0;
        var sample = new StringBuilder();
        EnumChildWindows(dlg, (h,unused)=>{
            if (!Own(h,pid,tid)) { others++; return true; }
            own++;
            if (!IsWindowVisible(h)) { hidden++; return true; }
            var type = Class(h);
            if (type=="Edit" && NameField(h,dlg,pid,tid,sample)) { name=h; fields++; }
            if (type=="DirectUIHWND") direct++;
            if (type=="ComboBox" || type=="ComboBoxEx32") combos++;
            if (type=="Button") {
                int id=GetDlgCtrlID(h);
                if (sample.Length<140) sample.Append(" button=").Append(id);
                if (id==1) { accept=h; ok++; }
                if (id==2) { reject=h; back++; }
            }
            return true;
        }, IntPtr.Zero);
        if (tree.Length<360) tree.Append(" [own=").Append(own).Append(" hidden=").Append(hidden)
            .Append(" otherThread=").Append(others).Append(" directUI=").Append(direct)
            .Append(" combos=").Append(combos).Append(" filenames=").Append(fields)
            .Append(" save=").Append(ok).Append(" cancel=").Append(back)
            .Append(sample.ToString(0,Math.Min(sample.Length,180))).Append("]");
        if (fields!=1) return fields==0 ? "waiting-name-field" : "ambiguous-name-field";
        if (ok!=1 || back!=1) return "waiting-buttons";
        var button=cancel ? reject : accept;
        if (!Own(name,pid,tid) || !IsWindowEnabled(name) || !IsWindowEnabled(button)) return "waiting-enabled";
        // WM_GETTEXT, Unicode, fail if the other thread stalls.
        IntPtr result;
        var value = new StringBuilder(512);
        if (ReadName(name,13,(IntPtr)value.Capacity,value,2,400,out result)==IntPtr.Zero) return "waiting-text";
        if (value.ToString()!=(filled ? target : suggested)) {
            // The reader's click listener independently checked the full
            // proposed name. Permit only its exact Shell display stem here,
            // never a prefix, an alternative extension or a renamed target.
            if (!filled && value.ToString()==Path.GetFileNameWithoutExtension(suggested)) SuffixHidden=true;
            else if (value.Length==0) return "empty-name";
            else return filled ? "waiting-target" : "waiting-suggestion";
        }
        if (tree.Length<360) tree.Append(SuffixHidden ? " stem" : " full");
        if (!Own(dlg,pid,tid) || !Own(accept,pid,tid) || !Own(reject,pid,tid) || !Own(name,pid,tid))
            return "waiting-owner";
        if (!IsChild(dlg,name) || !IsChild(dlg,accept) || !IsChild(dlg,reject)) return "waiting-child";
        if (browser.HasExited || !IsWindowVisible(dlg)) return "waiting-visibility";
        if (!IsWindowEnabled(dlg)) {
            // Never dismiss a nested Shell notice. A blocked dialog is a
            // different failure from a control in another process.
            IntPtr popup=GetWindow(dlg,6); // GW_ENABLEDPOPUP
            return popup!=dlg && Own(popup,pid,tid) ? "waiting-owned-popup" : "waiting-enabled-dialog";
        }
        if (!cancel && !filled) {
            // Setting the edit's caption alone may leave the Shell combo
            // on its previous value. Select and replace in the owned edit
            // (EM_SETSEL / EM_REPLACESEL) so the control reports an edit.
            if (SendRange(name,0x00B1,IntPtr.Zero,(IntPtr)(-1),2,400,out result)==IntPtr.Zero ||
                !Own(name,pid,tid) || !IsChild(dlg,name) ||
                ReplaceText(name,0x00C2,(IntPtr)1,target,2,400,out result)==IntPtr.Zero)
                return "changed-target";
            filled=true;
            pending=dlg; pendingPid=pid; pendingTid=tid;
            return "named";
        }
        if (!cancel && (dlg!=pending || pid!=pendingPid || tid!=pendingTid ||
            File.Exists(target) || Directory.Exists(target))) return "changed-target";
        if (!PostMessage(button,0x00F5,IntPtr.Zero,IntPtr.Zero)) return "waiting-click";
        pending=dlg; pendingPid=pid; pendingTid=tid;
        return cancel ? "cancel-click" : "save-click";
    }
    public bool Closed() {
        return pending!=IntPtr.Zero && !Own(pending,pendingPid,pendingTid);
    }
    public string Probe(int[] ids, bool cancel) {
        if (browser.HasExited || Array.IndexOf(ids,browser.Id)<0) return "lost-browser";
        string stage="waiting-dialog";
        controls="";
        var tree=new StringBuilder();
        foreach (int id in ids) {
            try {
                using (Process process=Process.GetProcessById(id)) {
                    if (!Match(process)) continue;
                    foreach (ProcessThread thread in process.Threads) {
                        uint tid=(uint)thread.Id;
                        EnumThreadWindows(tid,(h,state)=>{
                            if (!Own(h,(uint)id,tid) || !IsWindowVisible(h) || Class(h)!="#32770") return true;
                            if (filled && h!=pending) return true;
                            string outcome=ProbeDialog(h,(uint)id,tid,cancel,tree);
                            if (tree.Length<420) tree.Append(" state=").Append(outcome);
                            if (stage=="waiting-dialog" || outcome!="waiting-name-field") stage=outcome;
                            // Hosted Windows can add a separate shell helper
                            // dialog. A non-match must not hide another owned
                            // Save As dialog on this same browser thread.
                            return stage!="named" && !stage.EndsWith("-click") && stage!="changed-target";
                        },IntPtr.Zero);
                        if (stage=="named" || stage.EndsWith("-click") || stage=="changed-target") return stage;
                    }
                }
            } catch (ArgumentException) {
            } catch (InvalidOperationException) {
            } catch (Win32Exception) { } // A renderer may disappear between polls.
        }
        controls=tree.ToString();
        return stage;
    }
}
'@
Add-Type -TypeDefinition $driver
$client = Join-Path $PSScriptRoot 'check-save-as.mjs'
$node = (Get-Command -Name node -CommandType Application | Select-Object -First 1).Source
& $node --check $client
if ($LASTEXITCODE) { throw 'Cannot parse companion test.' }
if ($InspectOnly) {
    [ordered]@{ compiled=$true; syntaxChecked=$true; nativeDialogRun=$false } | ConvertTo-Json -Compress
    return
}

$tempRoot = [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetFullPath($env:RUNNER_TEMP))
foreach ($item in @($Kit,$ChromeZip)) {
    if (!$item -or ![IO.Path]::IsPathFullyQualified($item) -or
        ![IO.Path]::GetFullPath($item).StartsWith($tempRoot + '\',[StringComparison]::OrdinalIgnoreCase) -or
        ([IO.File]::GetAttributes($item) -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Pass the unpacked runner kit and pinned Chrome ZIP under RUNNER_TEMP.'
    }
}
$expected = '15213afbf51b58d415731ad42d53fac7e2151b534c4325c2b14c5899e9ca9f31'
if ((Get-FileHash -LiteralPath $ChromeZip -Algorithm SHA256).Hash -ne $expected) {
    throw 'Chrome for Testing archive digest mismatch.'
}
$work = Join-Path $tempRoot ('tw-save-' + [guid]::NewGuid().ToString('N').Substring(0,12))
$profile = Join-Path $work 'profile'
$downloads = Join-Path $work 'downloads'
$outputFile = Join-Path $downloads '第 4 轮后 & [T6] 简报.md'
$chrome = Join-Path $work 'chrome-win64/chrome.exe'
$browser = $clientProcess = $proxy = $null
function New-ThreadWarpChildInfo([string]$Exe,[string[]]$Options) {
    $info = [Diagnostics.ProcessStartInfo]::new($Exe)
    $info.WorkingDirectory = $work
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $info.RedirectStandardError = $true
    $info.Environment.Clear()
    foreach ($key in @('SystemRoot','SystemDrive','WINDIR','ComSpec','ProgramFiles','ProgramFiles(x86)',
        'ProgramData','CommonProgramFiles','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS')) {
        $value = [Environment]::GetEnvironmentVariable($key)
        if ($value) { $info.Environment[$key] = $value }
    }
    foreach ($key in @('TEMP','TMP','TMPDIR')) { $info.Environment[$key] = Join-Path $work 'tmp' }
    foreach ($key in @('HOME','USERPROFILE')) { $info.Environment[$key] = Join-Path $work 'home' }
    $homePath = Join-Path $work 'home'
    $info.Environment['HOMEDRIVE'] = $homePath.Substring(0,2)
    $info.Environment['HOMEPATH'] = $homePath.Substring(2)
    $info.Environment['APPDATA'] = Join-Path $work 'home/roaming'
    $info.Environment['LOCALAPPDATA'] = Join-Path $work 'home/local'
    $info.Environment['PATH'] = Join-Path $env:SystemRoot 'System32'
    $info.Environment['RECAP_DISABLE_OS_CLIPBOARD'] = '1'
    foreach ($option in $Options) { $info.ArgumentList.Add($option) }
    return $info
}
function Close-ThreadWarpProcess([Diagnostics.Process]$Process) {
    if ($null -eq $Process) { return }
    try {
        if (!$Process.HasExited -and !$Process.WaitForExit(1800)) {
            $Process.Kill($true)
            if (!$Process.WaitForExit(5000)) { throw 'An isolated process did not exit.' }
        }
    } finally { $Process.Dispose() }
}
function Test-ThreadWarpDialog {
    $ui = [ThreadWarpSaveDialog]::new($browser,$chrome,$outputFile)
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $steps = @('cancel','save')
    $index = 0
    $pendingClick = $false
    $last = ''
    $proof = $null
    $priorTree = ''
    $lastHeartbeat = 0
    $treeCount = 0
    while ($timer.Elapsed.TotalSeconds -lt 200) {
        $next = $clientProcess.StandardOutput.ReadLineAsync()
        if (!$next.Wait(55000)) { throw 'Reader operation timed out.' }
        if ($null -eq $next.Result) { break }
        $row = $next.Result | ConvertFrom-Json
        if ($index -eq 2) {
            if ($proof -or $row.product -cne 'Chrome/159.0.8154.112' -or $row.turns -ne 7 -or
                $row.bookmark -ne 4 -or $row.pinned -ne 6 -or $row.cancelFiles -ne 0 -or
                !$row.retry -or !$row.unicodeName -or $row.proposedNames -ne 2 -or $row.verifiedBytes -le 0 -or
                !$row.completed -or $row.sha256 -cnotmatch '^[0-9a-f]{64}$' -or
                $row.external -ne 0 -or $row.errors -ne 0 -or $row.modelCalls -ne 0) {
                throw 'Unexpected save evidence.'
            }
            $proof = $row
            continue
        }
        if ($row.action -cne $steps[$index] -or $browser.HasExited) { throw 'Unexpected dialog sequence.' }
        $reply = 'wait'
        if (!$pendingClick) {
            $mark = $ui.Probe([int[]]$row.pids,($index -eq 0))
            if ($ui.Controls -and $ui.Controls -cne $priorTree -and $treeCount -lt 12) {
                Write-Host "Save As $($row.action) controls --$($ui.Controls)"
                $treeCount++
                $priorTree = $ui.Controls
            }
            $pendingClick = $mark -ceq ($row.action + '-click')
            if ($mark -in 'changed-target','lost-browser') { throw 'The expected native dialog changed.' }
        } elseif ($ui.Closed()) {
            if ($index -eq 0 -and [IO.Directory]::GetFileSystemEntries($downloads).Count) {
                throw 'Cancel created an unexpected file.'
            }
            $index++
            $reply = $mark = 'dismissed'
            $pendingClick = $false
        } else { $mark = 'waiting-close' }
        $elapsed = [int]$timer.Elapsed.TotalSeconds
        if ($last -cne $mark -or $elapsed -ge $lastHeartbeat + 12) {
            Write-Host "Save As $($row.action) -- $mark (+$elapsed s)"
            $last = $mark
            $lastHeartbeat = $elapsed
        }
        $clientProcess.StandardInput.WriteLine($reply)
        $clientProcess.StandardInput.Flush()
    }
    if (!$clientProcess.WaitForExit(5000) -or !$errors.Wait(2500)) { throw 'Reader shutdown timed out.' }
    if ($clientProcess.ExitCode -or !$proof -or $errors.Result) {
        if ($errors.Result -match '^Save As diagnostic stopped at ([a-z-]+)\s*$') {
            Write-Host "Save As stopped at $($Matches[1])"
        }
        throw 'Reader test failed or no native dialog was verified.'
    }
    if (!$browser.WaitForExit(8000) -or $browser.ExitCode) { throw 'Browser did not shut down normally.' }
    $items = [IO.Directory]::GetFileSystemEntries($downloads)
    $expectedName = [IO.File]::Exists($outputFile)
    Write-Host "Save As after exit -- files=$($items.Length) expected=$expectedName"
    if ($items.Length -ne 1 -or !$expectedName -or $items[0] -cne $outputFile) {
        throw 'Unexpected directory after browser shutdown.'
    }
    $bytes = [IO.File]::ReadAllBytes($outputFile)
    $actual = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
    if ($bytes.Length -ne $proof.verifiedBytes -or $actual -cne $proof.sha256) {
        throw 'Saved file content changed during browser shutdown.'
    }
    $proof | Add-Member -NotePropertyMembers @{suffixHidden=$ui.SuffixHidden;afterExit=$true}
    return $proof
}

$null = New-Item -Path $work -ItemType Directory
try {
    [IO.Compression.ZipFile]::ExtractToDirectory($ChromeZip,$work)
    if ((Get-FileHash -LiteralPath $chrome -Algorithm SHA256).Hash -ne
        '4b1329067f1aff5e187ddee67383f26281951f6435569cd5129659b7b429d521') {
        throw 'Chrome for Testing binary digest mismatch.'
    }
    # The Shell may resolve known folders while it populates the Save As
    # view, before it switches to the destination proposed by the browser.
    foreach ($path in @('home/local','home/roaming','home/Desktop','home/Documents','home/Downloads',
        'home/Pictures','home/Music','home/Videos','home/Links','home/Favorites','tmp','profile/Default','downloads')) {
        $null = [IO.Directory]::CreateDirectory((Join-Path $work $path))
    }
    # Equivalent to enabling "Ask where to save each file" in this fresh
    # profile. Keep the actual browser download manager and its native prompt.
    $prefs = @{
        download=@{prompt_for_download=$true;default_directory=$downloads;directory_upgrade=$true}
        savefile=@{default_directory=$downloads}
    } | ConvertTo-Json -Compress -Depth 4
    [IO.File]::WriteAllText((Join-Path $profile 'Default/Preferences'),$prefs)
    # A local listener that never forwards anything. The reader is loopback.
    $proxy = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
    $proxy.Start()
    $browserInfo = New-ThreadWarpChildInfo $chrome @(
        "--user-data-dir=$profile",'--no-first-run','--no-default-browser-check','--disable-extensions',
        '--disable-default-apps','--disable-component-update','--disable-background-networking',
        '--disable-sync','--disable-quic','--disable-gpu','--metrics-recording-only',
        "--proxy-server=http://127.0.0.1:$($proxy.LocalEndpoint.Port)",'--proxy-bypass-list=127.0.0.1',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--window-size=1100,850',
        '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','about:blank')
    $browser = [Diagnostics.Process]::Start($browserInfo)
    $null = $browser.StandardError.BaseStream.CopyToAsync([IO.Stream]::Null)
    $null = $browser.StandardOutput.BaseStream.CopyToAsync([IO.Stream]::Null)
    $info = New-ThreadWarpChildInfo $node @($client,'--hosted-save-as',$Kit,[string]$browser.Id)
    foreach ($key in @('GITHUB_ACTIONS','RUNNER_OS','RUNNER_ARCH','RUNNER_ENVIRONMENT')) {
        $info.Environment[$key] = [Environment]::GetEnvironmentVariable($key)
    }
    $info.Environment['RUNNER_TEMP'] = $tempRoot
    $info.RedirectStandardInput = $true
    $clientProcess = [Diagnostics.Process]::Start($info)
    $errors = $clientProcess.StandardError.ReadToEndAsync()
    $result = Test-ThreadWarpDialog
} finally {
    try { Close-ThreadWarpProcess $clientProcess }
    finally {
        try { Close-ThreadWarpProcess $browser }
        finally {
            if ($proxy) { $proxy.Stop() }
            for ($attempt=0; $attempt -lt 30 -and [IO.Directory]::Exists($work); $attempt++) {
                try { [IO.Directory]::Delete($work,$true) }
                catch [IO.IOException] { Start-Sleep -Milliseconds 200 }
                catch [UnauthorizedAccessException] { Start-Sleep -Milliseconds 200 }
            }
            if (Test-Path -LiteralPath $work) { throw 'Incomplete temporary profile cleanup.' }
        }
    }
}
$result | Add-Member -NotePropertyMembers @{nativeDialogRun=$true;nativeSaveAs=$true;cleaned=$true;platform='win32'}
$result | ConvertTo-Json -Compress
