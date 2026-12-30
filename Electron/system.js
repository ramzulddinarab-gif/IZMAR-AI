const { execFile } = require('child_process');

// Run PowerShell. Spoken words are passed as variables, never pasted into the script.
const ps = (script, env = {}) => new Promise((resolve, reject) => {
  execFile('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { env: { ...process.env, ...env }, windowsHide: true, timeout: 20000, maxBuffer: 5e6 },
    (e, out) => (e ? reject(e) : resolve(out.trim())));
});

const radio = (kind, on) => ps(`
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$as = ([System.WindowsRuntimeSystemExtensions].GetMethods() | ? { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Wait($op, $type) { $t = $as.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait() | Out-Null; $t.Result }
[Windows.Devices.Radios.Radio,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Radios.RadioAccessStatus,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
Wait ([Windows.Devices.Radios.Radio]::RequestAccessAsync()) ([Windows.Devices.Radios.RadioAccessStatus]) | Out-Null
$r = Wait ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]]) | ? { $_.Kind -eq '${kind}' }
if (-not $r) { exit 1 }
$s = Wait ($r.SetStateAsync('${on ? 'On' : 'Off'}')) ([Windows.Devices.Radios.RadioAccessStatus])
if ($s -ne 'Allowed') { exit 1 }`);

// 173 mute, 174 volume down, 175 volume up
const volumeKeys = (key, times) => ps(`$w = New-Object -ComObject WScript.Shell; 1..${times} | % { $w.SendKeys([char]${key}) }`);

// Read and set the exact Windows volume
const AUDIO = `
Add-Type @"
using System; using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume { int a(); int b(); int c(); int d(); int SetScalar(float v, IntPtr g); int e(); int GetScalar(out float v); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid id, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int a(); int GetDefault(int flow, int role, out IMMDevice d); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Enumerator {}
public class Audio {
  static IAudioEndpointVolume V() {
    IMMDevice d; ((IMMDeviceEnumerator)new Enumerator()).GetDefault(0, 1, out d);
    var id = typeof(IAudioEndpointVolume).GUID; object o; d.Activate(ref id, 23, IntPtr.Zero, out o);
    return (IAudioEndpointVolume)o;
  }
  public static float Get() { float v; V().GetScalar(out v); return v; }
  public static void Set(float v) { V().SetScalar(v, IntPtr.Zero); }
}
"@
`;
const clamp = (value) => `[Math]::Max(0, [Math]::Min(100, [Math]::Round(${value})))`;
// { to: 40 } sets 40%. { by: -20 } takes 20 off the current level.
const volume = ({ to, by }) => ps(AUDIO + `
$n = ${clamp(to ?? `[Audio]::Get() * 100 + (${by})`)}
[Audio]::Set($n / 100); $n`);
const brightness = ({ to, by }) => ps(`
$now = (Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness).CurrentBrightness
$n = ${clamp(to ?? `$now + (${by})`)}
Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{ Timeout = 1; Brightness = [byte]$n } | Out-Null
$n`);

// Work with the windows themselves, which also covers Store apps and folder windows
const NATIVE = `
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class Win {
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint id);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static List<string[]> List() {
    var found = new List<string[]>();
    EnumWindows((h, l) => {
      var t = new StringBuilder(300); var c = new StringBuilder(100); uint id;
      GetWindowText(h, t, 300); GetClassName(h, c, 100); GetWindowThreadProcessId(h, out id);
      if (IsWindowVisible(h) && t.Length > 0) found.Add(new[] { h.ToString(), id.ToString(), c.ToString(), t.ToString() });
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@
`;
const windows = () => ps(NATIVE + `
ConvertTo-Json -Compress @([Win]::List() | % { @{ h = $_[0]; proc = (Get-Process -Id $_[1]).ProcessName; cls = $_[2]; title = $_[3] } })`)
  .then((j) => [].concat(JSON.parse((j || '[]').replace(/[\u0000-\u001f]/g, ' '))));

// The window you are using right now
const active = () => ps(NATIVE + `
$h = [Win]::GetForegroundWindow().ToString()
$w = [Win]::List() | ? { $_[0] -eq $h } | Select-Object -First 1
if ($w) { ConvertTo-Json -Compress @{ proc = (Get-Process -Id $w[1]).ProcessName; title = $w[3] } }`)
  .then((j) => (j ? JSON.parse(j.replace(/[\u0000-\u001f]/g, ' ')) : null));

// A second way to close folder windows, through Windows itself
const closeExplorer = () => ps(`@((New-Object -ComObject Shell.Application).Windows()) | ? { $_.FullName -like '*\\explorer.exe' } | % { $_.Quit() }`);

// Same as clicking X, so unsaved work still gets a "Save?" prompt
const closeWindows = (handles) => ps(NATIVE + `
$env:ZX_H -split ',' | % { [Win]::PostMessage([IntPtr][long]$_, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null }`, { ZX_H: handles.join(',') });

const keys = (code, times = 1) => ps(`$w = New-Object -ComObject WScript.Shell; 1..${times} | % { $w.SendKeys([char]${code}) }`);
const paste = () => ps(`(New-Object -ComObject WScript.Shell).SendKeys('^v')`);
const showDesktop = () => ps(`(New-Object -ComObject Shell.Application).MinimizeAll()`);
const battery = () => ps(`(Get-CimInstance Win32_Battery).EstimatedChargeRemaining`);

// Close only the browser tabs whose title contains the name, without the mouse
const closeTabs = (name) => ps(`
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]
$type = { param($t) New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, $t) }
$ids = @(Get-Process chrome,msedge,brave -ErrorAction SilentlyContinue | % Id)
$n = 0
foreach ($w in $A::RootElement.FindAll('Children', [System.Windows.Automation.Condition]::TrueCondition)) {
  if ($ids -notcontains $w.Current.ProcessId) { continue }
  foreach ($tab in $w.FindAll('Descendants', (& $type ([System.Windows.Automation.ControlType]::TabItem)))) {
    if ($tab.Current.Name -notlike "*$env:ZT*") { continue }
    $x = $tab.FindFirst('Descendants', (& $type ([System.Windows.Automation.ControlType]::Button)))
    $count = { @($w.FindAll('Descendants', (& $type ([System.Windows.Automation.ControlType]::TabItem))) | ? { $_.Current.Name -like "*$env:ZT*" }).Count }
    $before = & $count
    if ($x) { $x.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); Start-Sleep -Milliseconds 600 }
    if ((& $count) -ge $before) {
      try {
        $pick = $tab.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern)
        $w.SetFocus(); $pick.Select(); Start-Sleep -Milliseconds 400
        if ($pick.Current.IsSelected -and $tab.Current.Name -like "*$env:ZT*") { (New-Object -ComObject WScript.Shell).SendKeys('^w'); Start-Sleep -Milliseconds 600 }
      } catch {}
    }
    if ((& $count) -lt $before) { $n++ }
  }
}
$n`, { ZT: name }).then(Number);

// Go to the address in the tab that site already has
const reuseTab = (name, url) => ps(`
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Windows.Forms
Add-Type -Name F -Namespace Z -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h); [DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h,int c); [DllImport("user32.dll")] public static extern void keybd_event(byte k,byte s,uint f,int e);'
$A = [System.Windows.Automation.AutomationElement]
$tabs = New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)
$ids = @(Get-Process chrome,msedge,brave -ErrorAction SilentlyContinue | % Id)
foreach ($w in $A::RootElement.FindAll('Children', [System.Windows.Automation.Condition]::TrueCondition)) {
  if ($ids -notcontains $w.Current.ProcessId) { continue }
  foreach ($t in $w.FindAll('Descendants', $tabs)) {
    if ($t.Current.Name -notlike "*$env:ZT*") { continue }
    $h = [IntPtr]$w.Current.NativeWindowHandle
    [Z.F]::keybd_event(18,0,0,0); [Z.F]::keybd_event(18,0,2,0)
    if ([Z.F]::IsIconic($h)) { [Z.F]::ShowWindow($h, 9) | Out-Null }
    [Z.F]::SetForegroundWindow($h) | Out-Null
    $t.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select(); Start-Sleep -Milliseconds 400
    if ([Z.F]::GetForegroundWindow() -ne $h) { exit }
    Set-Clipboard $env:ZU
    foreach ($k in '^l', '^v', '{ENTER}') { [System.Windows.Forms.SendKeys]::SendWait($k); Start-Sleep -Milliseconds 150 }
    'ok'; exit
  }
}`, { ZT: name, ZU: url }).then((o) => o === 'ok');

const listTabs = () => ps(`
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]
$tabs = New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)
$ids = @(Get-Process chrome,msedge,brave -ErrorAction SilentlyContinue | % Id)
foreach ($w in $A::RootElement.FindAll('Children', [System.Windows.Automation.Condition]::TrueCondition)) {
  if ($ids -contains $w.Current.ProcessId) { $w.FindAll('Descendants', $tabs) | % { $_.Current.Name } } }`);

const startApps = () => ps('Get-StartApps | ConvertTo-Json -Compress').then((j) => [].concat(JSON.parse(j.replace(/[\u0000-\u001f]/g, ' '))));

module.exports = { closeExplorer, reuseTab, listTabs, closeTabs, radio, volume, brightness, startApps, windows, closeWindows, keys, active, paste, showDesktop, battery };
