# Exercise the shipped Windows PowerShell picker, without launching a browser.
# UI Automation is confined to the child process's own dialog on a hosted VM.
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

# UIA must run on a separate MTA thread so the STA can dispatch the modal dialog.
# Enumerate only the thread calling ShowDialog. Never search the entire desktop,
# type global keystrokes or use the clipboard. Control IDs are locale-independent.
$driver = @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;

public static class ThreadWarpPickerTest {
    const string Title = "ThreadWarp - Open an Antigravity transcript";
    delegate bool WindowCallback(IntPtr window, IntPtr state);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern bool EnumThreadWindows(uint thread, WindowCallback fn, IntPtr state);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetWindowText(IntPtr window, StringBuilder title, int count);

    static readonly int owner = Process.GetCurrentProcess().Id;
    static Thread worker;
    static volatile string stage = "waiting for picker";
    static volatile bool clicked;

    static AutomationElement Find(AutomationElement root, string id) {
        return root.FindFirst(TreeScope.Descendants, new AndCondition(
            new PropertyCondition(AutomationElement.ProcessIdProperty, owner),
            new PropertyCondition(AutomationElement.AutomationIdProperty, id)));
    }
    static bool Fill(AutomationElement dialog, string path) {
        foreach (string id in new [] { "1148", "FileNameControlHost", "1152" }) {
            var field = Find(dialog, id);
            if (field == null) continue;
            var edit = field.FindFirst(TreeScope.Descendants, new AndCondition(
                new PropertyCondition(AutomationElement.ProcessIdProperty, owner),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit))) ?? field;
            object value;
            if (!edit.Current.IsEnabled || !edit.TryGetCurrentPattern(ValuePattern.Pattern, out value)) continue;
            var input = (ValuePattern)value;
            if (input.Current.IsReadOnly) continue;
            input.SetValue(path);
            if (input.Current.Value == path) return true;
        }
        return false;
    }
    static bool Act(IntPtr handle, string path, bool cancel) {
        var dialog = AutomationElement.FromHandle(handle);
        if (dialog.Current.ProcessId != owner || dialog.Current.Name != Title ||
            dialog.Current.ClassName != "#32770") return false;
        stage = "waiting for file name";
        if (!cancel && !Fill(dialog, path)) return false;
        stage = cancel ? "waiting for Cancel" : "waiting for Open";
        var button = Find(dialog, cancel ? "2" : "1");
        object command;
        if (button == null || !button.Current.IsEnabled ||
            !button.TryGetCurrentPattern(InvokePattern.Pattern, out command)) return false;
        if (button.Current.ControlType != ControlType.Button &&
            button.Current.ControlType != ControlType.SplitButton) return false;
        stage = "invoking button";
        ((InvokePattern)command).Invoke();
        clicked = true;
        return true;
    }
    public static void Start(string path, bool cancel) {
        uint thread = GetCurrentThreadId();
        worker = new Thread(() => {
            var time = Stopwatch.StartNew();
            while (time.ElapsedMilliseconds < 20000) {
                Thread.Sleep(150);
                IntPtr window = IntPtr.Zero;
                EnumThreadWindows(thread, (hwnd, unused) => {
                    var title = new StringBuilder(160);
                    GetWindowText(hwnd, title, title.Capacity);
                    if (title.ToString() != Title) return true;
                    window = hwnd;
                    return false;
                }, IntPtr.Zero);
                if (window == IntPtr.Zero) continue;
                try { if (Act(window, path, cancel)) return; }
                catch (Exception ex) { stage += " (" + ex.GetType().Name + ")"; }
            }
            Console.Error.WriteLine("Picker timeout: " + stage);
            Environment.Exit(2);
        });
        worker.IsBackground = true;
        worker.SetApartmentState(ApartmentState.MTA);
        worker.Start();
    }
    public static void Finish() {
        if (!worker.Join(4000) || !clicked) throw new InvalidOperationException("Picker did not finish: " + stage);
    }
}
'@
$setup = @'
$ErrorActionPreference = 'Stop'
if ([Threading.Thread]::CurrentThread.GetApartmentState() -ne 'STA') { throw 'Expected STA.' }
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase
$refs = @('System.dll', [Windows.Automation.AutomationElement].Assembly.Location,
    [Windows.Automation.AutomationElementIdentifiers].Assembly.Location, [Windows.Rect].Assembly.Location)
$driverSource = [IO.File]::ReadAllText([IO.Path]::Combine($env:TMPDIR, 'Picker.cs'))
Add-Type -TypeDefinition $driverSource -ReferencedAssemblies $refs
[ThreadWarpPickerTest]::Start($env:TW_FILE, ($env:TW_ACTION -eq 'cancel'))
'@
$command = $setup + "`n" + $picker + "`n[ThreadWarpPickerTest]::Finish()"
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
function Test-PickerAction([string]$Action) {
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
    foreach ($key in @('TEMP','TMP','TMPDIR','HOME','APPDATA','LOCALAPPDATA','USERPROFILE')) {
        $info.Environment[$key] = $work
    }
    $info.Environment['PATH'] = (Join-Path $env:SystemRoot 'System32')
    $info.Environment['RECAP_DISABLE_OS_CLIPBOARD'] = '1'
    $info.Environment['TW_FILE'] = $selected
    $info.Environment['TW_ACTION'] = $Action
    $process = [Diagnostics.Process]::Start($info)
    $bytes = [IO.MemoryStream]::new()
    try {
        $output = $process.StandardOutput.BaseStream.CopyToAsync($bytes)
        $errors = $process.StandardError.ReadToEndAsync()
        if (!$process.WaitForExit(40000)) {
            $process.Kill()
            $null = $process.WaitForExit(3000)
            throw "Native picker exceeded the time limit for $Action."
        }
        $null = $output.GetAwaiter().GetResult()
        $err = $errors.GetAwaiter().GetResult()
        if ($process.ExitCode -ne 0 -or $err) { throw "Picker $Action failed. $err" }
        $expected = if ($Action -eq 'open') { $selected } else { '' }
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
    Test-PickerAction 'open'
    Test-PickerAction 'cancel'
    if ((Get-FileHash -LiteralPath $selected).Hash -cne $before) { throw 'Sample changed.' }
    [ordered]@{ platform = 'win32'; nativeDialog = 'OpenFileDialog'; unicodePathExact = $true;
        cancelBytes = 0; sampleUnchanged = $true } | ConvertTo-Json -Compress
} finally {
    Remove-Item -LiteralPath $work -Recurse -Force
}
