# Exercise the shipped Windows PowerShell picker, without launching a browser.
# The STA test driver is confined to the child process's own dialog on a hosted VM.
[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string] $Kit,
    [switch] $InspectOnly
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (!$InspectOnly -and (!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or
    $env:RUNNER_OS -cne 'Windows' -or $env:RUNNER_ARCH -cne 'X64' -or
    $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or !$env:RUNNER_TEMP -or
    [Runtime.InteropServices.RuntimeInformation]::ProcessArchitecture -ne 'X64')) {
    throw 'Run the dialog test on a GitHub-hosted Windows x64 runner only.'
}
$reader = Join-Path $Kit 'scripts/windows/reader.mjs'
$source = Join-Path $PSScriptRoot 'reader.mjs'
if ((Get-FileHash -LiteralPath $reader).Hash -cne (Get-FileHash -LiteralPath $source).Hash) {
    throw 'Packaged reader differs from the reviewed source.'
}
$text = [IO.File]::ReadAllText($source)
$parts = [regex]::Matches($text, '(?ms)^const dialog=String\.raw`([^`]+)`;$')
if ($parts.Count -ne 1 -or !$text.Contains("'-NoLogo','-NoProfile','-STA','-Command',dialog")) {
    throw 'Review the changed picker invocation before testing it.'
}
$picker = $parts[0].Groups[1].Value

# Run on the dialog's own STA. Cross-apartment UIA calls can block while the
# modal shell dialog waits for its caller. Inspect only this thread's windows.
$driver = @'
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

public static class ThreadWarpPickerTest {
    static readonly string Title = Environment.GetEnvironmentVariable("TW_TITLE");
    const uint BM_CLICK = 0x00F5;
    delegate bool WindowCallback(IntPtr window, IntPtr state);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll")] static extern bool EnumThreadWindows(uint thread, WindowCallback fn, IntPtr state);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, WindowCallback fn, IntPtr state);
    [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetClassName(IntPtr window, StringBuilder name, int count);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetWindowText(IntPtr window, StringBuilder title, int count);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern bool SetWindowText(IntPtr window, string text);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

    static readonly uint owner = (uint)Process.GetCurrentProcess().Id;
    static readonly Timer timer = new Timer { Interval = 250 };
    static readonly Stopwatch elapsed = new Stopwatch();
    static uint thread;
    static bool clicked, reported, filled, active;
    static long firstTick;
    static string previous;
    static void Mark(string name) {
        if (name == previous) return;
        File.AppendAllText(Environment.GetEnvironmentVariable("TW_TRACE"), name + "\n");
        previous = name;
    }
    static bool Own(IntPtr window) {
        uint process;
        return GetWindowThreadProcessId(window, out process) == thread && process == owner;
    }
    static string Class(IntPtr window) {
        var name = new StringBuilder(64);
        GetClassName(window, name, name.Capacity);
        return name.ToString();
    }
    static string Text(IntPtr window, int size) {
        var text = new StringBuilder(size + 1);
        GetWindowText(window, text, text.Capacity);
        return text.ToString();
    }
    static bool FileNameEdit(IntPtr control, IntPtr dialog) {
        // cmb13 (1148) is the combo containing the edit. Older dialogs
        // expose edt1 (1152). Do not touch the location or search boxes.
        for (var p = control; p != dialog && p != IntPtr.Zero && Own(p); p = GetParent(p)) {
            int id = GetDlgCtrlID(p);
            if (id == 1148 || id == 1152) return true;
        }
        return false;
    }
    static void Act(string path, bool cancel) {
        IntPtr dialog = IntPtr.Zero, edit = IntPtr.Zero, button = IntPtr.Zero;
        EnumThreadWindows(thread, (hwnd, state) => {
            if (!Own(hwnd) || Class(hwnd) != "#32770" || Text(hwnd, 160) != Title) return true;
            dialog = hwnd;
            return false;
        }, IntPtr.Zero);
        if (dialog == IntPtr.Zero) { Mark("waiting-dialog"); return; }
        var controls = new StringBuilder();
        EnumChildWindows(dialog, (hwnd, state) => {
            if (!Own(hwnd) || !IsWindowVisible(hwnd)) return true;
            int id = GetDlgCtrlID(hwnd);
            var kind = Class(hwnd);
            if (!reported && (kind == "Button" || kind == "Edit" || kind == "ComboBox"))
                controls.Append(" " + kind + "=" + id + "/" + GetDlgCtrlID(GetParent(hwnd)));
            if (kind == "Edit" && FileNameEdit(hwnd, dialog)) edit = hwnd;
            if (kind == "Button" && id == (cancel ? 2 : 1)) button = hwnd;
            return true;
        }, IntPtr.Zero);
        if (!reported && controls.Length != 0) { Mark("controls" + controls); reported = true; }
        if (!cancel) {
            if (edit == IntPtr.Zero || !IsWindowEnabled(edit)) { Mark("waiting-name"); return; }
            if (!filled) {
                Mark("setting-name");
                if (!SetWindowText(edit, path)) return;
                filled = true;
                return; // let the dialog process the change before clicking
            }
            if (Text(edit, path.Length + 1) != path) { Mark("name-mismatch"); return; }
        }
        if (button == IntPtr.Zero || !IsWindowEnabled(button)) { Mark("waiting-button"); return; }
        Mark(cancel ? "cancel-button" : "open-button");
        if (!PostMessage(button, BM_CLICK, IntPtr.Zero, IntPtr.Zero)) return;
        clicked = true;
    }
    public static void Start(string path, bool cancel) {
        thread = GetCurrentThreadId();
        elapsed.Start();
        timer.Tick += (sender, args) => {
            timer.Stop();
            // Cold shell startup can block the STA before it pumps a single timer.
            // The parent bounds that startup separately. Keep a 20s interaction budget.
            if (!active) {
                active = true;
                firstTick = elapsed.ElapsedMilliseconds;
                Mark("message-loop-ms-" + firstTick);
            }
            if (elapsed.ElapsedMilliseconds - firstTick > 20000) { Mark("dialog-timeout"); Environment.Exit(2); }
            try { if (!clicked) Act(path, cancel); }
            catch (Exception ex) { Mark("driver-error-" + ex.GetType().Name); Environment.Exit(3); }
            timer.Start();
        };
        timer.Start();
        Mark("timer-started");
    }
    public static void Finish() {
        timer.Stop();
        timer.Dispose();
        Mark("dialog-returned");
        if (!clicked) throw new InvalidOperationException("No button was clicked.");
    }
}
'@
$setup = @'
$ErrorActionPreference = 'Stop'
[IO.File]::AppendAllText($env:TW_TRACE, "powershell-started`n")
if ([Threading.Thread]::CurrentThread.GetApartmentState() -ne 'STA') { throw 'Expected STA.' }
Add-Type -AssemblyName System.Windows.Forms
$refs = @('System.dll', [Windows.Forms.Timer].Assembly.Location)
$driverSource = [IO.File]::ReadAllText([IO.Path]::Combine($env:TMPDIR, 'Picker.cs'))
[IO.File]::AppendAllText($env:TW_TRACE, "compiling-driver`n")
Add-Type -TypeDefinition $driverSource -ReferencedAssemblies $refs
[Threading.Thread]::CurrentThread.CurrentUICulture = [Globalization.CultureInfo]::GetCultureInfo($env:TW_UI)
[ThreadWarpPickerTest]::Start($env:TW_FILE, ($env:TW_ACTION -eq 'cancel'))
'@
$finish = @'
[ThreadWarpPickerTest]::Finish()
if ($picker.Filter -cne $env:TW_FILTER) { throw 'Unexpected JSONL filter.' }
if ($picker.InitialDirectory -cne [string]$env:TW_INITIAL) { throw 'Unexpected starting folder.' }
'@
$command = $setup + "`n" + $picker + "`n" + $finish
$parseErrors = $null
$null = [Management.Automation.Language.Parser]::ParseInput($command, [ref]$null, [ref]$parseErrors)
if ($parseErrors.Count) { throw 'Invalid picker PowerShell script.' }
if ($InspectOnly) {
    $options = [Microsoft.CodeAnalysis.CSharp.CSharpParseOptions]::Default.WithLanguageVersion('CSharp5')
    $tree = [Microsoft.CodeAnalysis.CSharp.CSharpSyntaxTree]::ParseText($driver, $options)
    if (@($tree.GetDiagnostics()).Count) { throw 'Invalid dialog driver syntax.' }
    [ordered]@{ sourceMatches = $true; syntaxChecked = $true; dialogRun = $false } | ConvertTo-Json -Compress
    return
}

$work = Join-Path $env:RUNNER_TEMP ('tw-picker-' + [guid]::NewGuid().ToString('N'))
$selected = Join-Path $work "样例 第七轮 & # [T7] 100% O'Brien (`$1).jsonl"
$exe = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
function Test-PickerAction([string]$Action, [string]$Language, [string]$Scenario) {
    $case = "$Language-$Scenario-$Action"
    $profileRoot = Join-Path $work $case
    $null = [IO.Directory]::CreateDirectory($profileRoot)
    $initial = ''
    $expected = $selected
    $entry = $selected
    if ($Scenario -ne 'fallback') {
        $initial = Join-Path $profileRoot '.gemini\antigravity\brain'
        $null = [IO.Directory]::CreateDirectory($initial)
        if ($Scenario -eq 'relative') {
            # Exercise the exact File name from Preview. The test directory
            # stands in for a selected folder. Also try nested session layouts.
            $entry = '.system_generated\logs\transcript_full.jsonl'
            if ($Language -eq 'en-US') { $entry = 'v2\test\example\group\示例 07\' + $entry }
            $expected = Join-Path $initial $entry
            $null = [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($expected))
            [IO.File]::Copy($selected, $expected)
        }
        if ($Scenario -eq 'default') {
            # The basename alone only resolves in the expected starting folder.
            $entry = 'transcript_full.jsonl'
            $expected = Join-Path $initial $entry
            [IO.File]::Copy($selected, $expected)
        }
    }
    $zh = $Language -eq 'zh-CN'
    $info = [Diagnostics.ProcessStartInfo]::new($exe)
    $info.WorkingDirectory = $work
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    foreach ($arg in @('-NoLogo','-NoProfile','-STA','-Command',$command)) {
        $info.ArgumentList.Add($arg)
    }
    $info.Environment.Clear()
    foreach ($key in @('SystemRoot','SystemDrive','WINDIR','ComSpec','ProgramFiles','ProgramData')) {
        $info.Environment[$key] = [Environment]::GetEnvironmentVariable($key)
    }
    foreach ($key in @('TEMP','TMP','TMPDIR')) { $info.Environment[$key] = $work }
    foreach ($key in @('HOME','APPDATA','LOCALAPPDATA','USERPROFILE')) { $info.Environment[$key] = $profileRoot }
    $info.Environment['TW_UI'] = $Language
    $info.Environment['TW_TITLE'] = if ($zh) { 'ThreadWarp - 打开 Antigravity 对话日志' } else { 'ThreadWarp - Open an Antigravity transcript' }
    $info.Environment['TW_FILTER'] = if ($zh) { 'Antigravity 对话日志 (*.jsonl)|*.jsonl' } else { 'Antigravity transcript (*.jsonl)|*.jsonl' }
    $info.Environment['TW_INITIAL'] = $initial
    $info.Environment['PATH'] = (Join-Path $env:SystemRoot 'System32')
    $info.Environment['RECAP_DISABLE_OS_CLIPBOARD'] = '1'
    $info.Environment['TW_FILE'] = $entry
    $info.Environment['TW_ACTION'] = $Action
    $trace = Join-Path $work ($case + '.trace')
    $info.Environment['TW_TRACE'] = $trace
    $process = [Diagnostics.Process]::Start($info)
    $bytes = [IO.MemoryStream]::new()
    try {
        $output = $process.StandardOutput.BaseStream.CopyToAsync($bytes)
        $errors = $process.StandardError.ReadToEndAsync()
        $clock = [Diagnostics.Stopwatch]::StartNew()
        $finished = $process.WaitForExit(90000)
        if (!$finished) {
            $process.Kill()
            $null = $process.WaitForExit(3000)
        }
        # The trace contains control IDs and fixed milestones only. Never print
        # stderr, which can contain a full path from PowerShell or a compiler.
        $stages = if (Test-Path -LiteralPath $trace) { Get-Content -LiteralPath $trace } else { 'no-start' }
        Write-Host "Picker $case -- $($stages -join ', ') ($($clock.ElapsedMilliseconds) ms)"
        if (!$finished) { throw "Native picker exceeded the time limit for $Action." }
        if (!$output.Wait(3000) -or !$errors.Wait(3000)) { throw "Picker $Action stream timeout." }
        if ($process.ExitCode -ne 0 -or $errors.Result) { throw "Picker $Action failed (exit $($process.ExitCode))." }
        if ((Get-FileHash -LiteralPath $expected).Hash -cne $before) { throw "Sample changed for $case." }
        if ($Action -eq 'cancel') { $expected = '' }
        if ([Convert]::ToBase64String($bytes.ToArray()) -cne
            [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($expected))) {
            throw "Unexpected picker output for $Action."
        }
    } finally {
        $process.Dispose()
        $bytes.Dispose()
    }
}

$null = New-Item -Path $work -ItemType Directory
try {
    [IO.File]::WriteAllText((Join-Path $work 'Picker.cs'), $driver)
    # Use the last question from the published walkthrough, with no user data.
    $example = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '../preview.mjs'))
    $last = [regex]::Match($example, "(?m)^  \['([^']+)'\],$")
    if (!$last.Success) { throw 'Missing public walkthrough question.' }
    $row = @{ step_index = 12; status = 'DONE'; source = 'USER_EXPLICIT'; type = 'USER_INPUT';
        content = "<USER_REQUEST>`n$($last.Groups[1].Value)`n</USER_REQUEST>" }
    [IO.File]::WriteAllText($selected, ($row | ConvertTo-Json -Compress) + "`r`n")
    $before = (Get-FileHash -LiteralPath $selected).Hash
    Test-PickerAction 'open'   'en-US' 'fallback'
    Test-PickerAction 'cancel' 'zh-CN' 'fallback'
    Test-PickerAction 'open'   'zh-CN' 'default'
    Test-PickerAction 'open'   'en-US' 'custom'
    Test-PickerAction 'cancel' 'en-US' 'default'
    Test-PickerAction 'open'   'zh-CN' 'relative'
    Test-PickerAction 'open'   'en-US' 'relative'
    if ((Get-FileHash -LiteralPath $selected).Hash -cne $before) { throw 'Sample changed.' }
    [ordered]@{ platform = 'win32'; nativeDialog = 'OpenFileDialog'; unicodePathExact = $true;
        languages = @('zh-CN','en-US'); initialFolder = $true; fallback = $true; customPath = $true
        cancelBytes = 0; sampleUnchanged = $true; relativeFileName = $true } | ConvertTo-Json -Compress
} finally {
    Remove-Item -LiteralPath $work -Recurse -Force
}
