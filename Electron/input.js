// Reads what's on screen (Windows accessibility) and moves the mouse like a person
const { execFile } = require('child_process');
const BASE = `
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Windows.Forms
Add-Type -Name U -Namespace Z -MemberDefinition '[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y); [DllImport("user32.dll")] public static extern void mouse_event(uint f,int x,int y,int d,int e); [DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h,int c); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h); [DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr h); [DllImport("user32.dll")] public static extern void keybd_event(byte k,byte s,uint f,int e);'
[Z.U]::SetProcessDPIAware() | Out-Null
`;
const ps = (script, env = {}) => new Promise((res, rej) => execFile('powershell',
  ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(BASE + script, 'utf16le').toString('base64')],
  { env: { ...process.env, ...env }, windowsHide: true, timeout: 25000, maxBuffer: 5e6 }, (e, o, err) => (e ? rej(new Error('Windows step failed: ' + ((String(err).match(/<S S="Error">([^<]*)/)?.[1] || (/CLIXML/.test(err) ? '' : String(err).split('\n')[0])).replace(/_x000D__x000A_/g, '').slice(0, 150) || 'no reason given'))) : res(o.trim()))));

// One PowerShell stays running, so reading and clicking start at once
let shellProc, waiting, buffer = '', line = Promise.resolve();
function start() {
  shellProc = require('child_process').spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', '-'], { windowsHide: true });
  shellProc.stdout.setEncoding('utf8');
  shellProc.stdout.on('data', (d) => { buffer += d; const end = buffer.indexOf('##END##'); if (end >= 0 && waiting) { const out = buffer.slice(0, end).trim(); buffer = ''; waiting(out); } });
  shellProc.stderr.resume();
  shellProc.on('exit', () => { shellProc = null; });
  send('[Console]::OutputEncoding = [Text.Encoding]::UTF8\n' + BASE);
}
const send = (script) => shellProc.stdin.write(`try { iex ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(script).toString('base64')}'))) } catch { '##ERR##' + $_ }\n`);
function live(script) {
  const job = line.then(() => new Promise((res, rej) => {
    if (!shellProc) start();
    const timer = setTimeout(() => { shellProc?.kill(); shellProc = null; buffer = ''; waiting = null; rej(new Error('Screen reader timed out')); }, 25000);
    waiting = (out) => { clearTimeout(timer); waiting = null; out.includes('##ERR##') ? rej(new Error(out.split('##ERR##')[1])) : res(out); };
    send(script); shellProc.stdin.write("'##END##'\n");
  }));
  line = job.catch(() => {});
  return job;
}

const read = () => live(`
Add-Type -Name V -Namespace Z -MemberDefinition '[DllImport("user32.dll")] public static extern System.IntPtr GetWindow(System.IntPtr h,uint c); [DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h); [DllImport("user32.dll")] public static extern int GetWindowTextLength(System.IntPtr h); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint id);'
$h = [Z.U]::GetForegroundWindow()
for ($i = 0; $i -lt 200 -and $h -ne [IntPtr]::Zero; $i++) {
  $id = 0; [Z.V]::GetWindowThreadProcessId($h, [ref]$id) | Out-Null
  if ([Z.V]::IsWindowVisible($h) -and -not [Z.U]::IsIconic($h) -and [Z.V]::GetWindowTextLength($h) -gt 0 -and (Get-Process -Id $id).ProcessName -notmatch 'electron|zentrix') { break }
  $h = [Z.V]::GetWindow($h, 2)
}
$w = [System.Windows.Automation.AutomationElement]::FromHandle($h)
$all = $w.FindAll('Descendants', [System.Windows.Automation.Condition]::TrueCondition)
$out = foreach ($e in $all) { $c = $e.Current; $r = $c.BoundingRectangle
  if ($c.Name -and -not $c.IsOffscreen -and $r.Width -gt 4) { @{ n = $c.Name; x = [int]$r.X; y = [int]$r.Y; w = [int]$r.Width; h = [int]$r.Height } } }
ConvertTo-Json -Compress @($out | Select-Object -First 700)`).then((j) => [].concat(JSON.parse((j || '[]').replace(/[\u0000-\u001f]/g, ' '))));

const pairs = (s) => new Set([...s.replace(/[^a-z0-9]/g, '')].map((c, i, a) => c + (a[i + 1] || '')));
function closest(items, want) { // forgives mishearing: "Mishield Quiz" finds "Mitchelle's Quiz"
  const w = pairs(want); let best, top = 0.4;
  for (const i of items) { const n = pairs(i.n.toLowerCase()); const s = 2 * [...w].filter((x) => n.has(x)).length / (w.size + n.size); if (s > top) { top = s; best = i; } }
  return best;
}
function find(items, label) {
  const want = label.toLowerCase().trim();
  const name = (i) => i.n.toLowerCase().trim();
  return items.find((i) => name(i) === want) || items.find((i) => name(i).startsWith(want)) || items.find((i) => name(i).includes(want)) || closest(items, want);
}

// A gentle curve, easing in and out, ending somewhere inside the button (not dead centre)
const style = { cursor: true, speed: 'fast', typing: 'fast' };
const SPEED = { fast: [8, 3], medium: [20, 8], slow: [35, 14] };
// Presses the control from inside the app: the mouse never moves
const click = (t) => live(`
$A = [System.Windows.Automation.AutomationElement]
$first = $A::FromPoint((New-Object Windows.Point ${Math.round(t.x + t.w / 2)}, ${Math.round(t.y + t.h / 2)}))
$e = $first; $done = $false; $o = $null
if ($first.Current.ControlType -ne [System.Windows.Automation.ControlType]::Edit) {
  for ($i = 0; $i -lt 5 -and $e -and -not $done; $i++) {
    if ($e.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$o)) { $o.Invoke(); $done = $true }
    elseif ($e.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$o)) { $o.Select(); $done = $true }
    elseif ($e.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$o)) { $o.Toggle(); $done = $true }
    else { $e = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($e) }
  }
}
if (-not $done) { if ($first.Current.ControlType -eq [System.Windows.Automation.ControlType]::Edit) { $first.SetFocus() } else { 'tap' } }`);
// A real mouse click, for buttons and list rows that ignore the quiet way
const tap = (t) => live(`[Z.U]::SetCursorPos(${Math.round(t.x + t.w / 2)}, ${Math.round(t.y + t.h / 2)}) | Out-Null; Start-Sleep -Milliseconds 120; [Z.U]::mouse_event(2,0,0,0,0); [Z.U]::mouse_event(4,0,0,0,0)`);
const KEYS = { back: '%{LEFT}', forward: '%{RIGHT}', close_tab: '^w', new_tab: '^t', next: '{DOWN}', previous: '{UP}',
  page_down: '{PGDN}', page_up: '{PGUP}', enter: '{ENTER}', escape: '{ESC}', save: '^s', select_all: '^a' };
const keys = (seq) => ps(`[System.Windows.Forms.SendKeys]::SendWait($env:ZK)`, { ZK: seq });
const press = (k) => ps(`[System.Windows.Forms.SendKeys]::SendWait($env:ZK)`, { ZK: KEYS[k] });
// Fast typing pastes at once; medium and human type letter by letter
const type = async (text) => {
  if (style.typing === 'fast') { require('electron').clipboard.writeText(text); return ps(`[System.Windows.Forms.SendKeys]::SendWait('^v')`); }
  const [lo, hi] = style.typing === 'medium' ? [15, 30] : [60, 170];
  return ps(`foreach ($c in $env:ZT.ToCharArray()) { $k = if ($c -eq [char]10) { '{ENTER}' } elseif ('+^%~(){}[]'.Contains($c)) { "{$c}" } else { "$c" }
[System.Windows.Forms.SendKeys]::SendWait($k); Start-Sleep -Milliseconds (Get-Random -Minimum ${lo} -Maximum ${hi}) }`, { ZT: text.replace(/\r/g, '').slice(0, 600) });
};

// Excel and Word are read and edited directly: exact and instant, no clicking
const office = (action, data) => ps(`
$m = [Runtime.InteropServices.Marshal]; $a = $env:ZA; $d = $env:ZD
function pretty($doc) {
  $n = 0; $marked = $doc.Content.Text.Contains('## ')
  foreach ($q in @($doc.Paragraphs)) { $line = $q.Range.Text.Trim(); if (-not $line) { continue }; $n++
    $kind = if ($line -match '^- ') { -49 } elseif ($line.StartsWith('# ')) { -63 } elseif ($line.StartsWith('## ')) { -3 } elseif (-not $marked -and $line.Length -lt 80 -and $line -notmatch '[.,;:!?]$') { $(if ($n -eq 1) { -63 } else { -3 }) } else { -1 }
    if ($line -match '^(#+|-) ') { $r = $q.Range.Duplicate; $r.SetRange($r.Start, $r.Start + $matches[0].Length); $r.Text = '' }
    $q.Style = $kind; $q.Range.Font.Reset(); $q.Range.ParagraphFormat.Reset()
    $q.Range.Font.Name = 'Calibri'
    if ($kind -eq -63) { $q.Alignment = 1; $q.Range.Font.Size = 24; $q.Range.Font.Color = 8210719 }
    elseif ($kind -eq -3) { $q.Range.Font.Size = 15; $q.Range.Font.Color = 8210719; $q.SpaceBefore = 14; $q.SpaceAfter = 6 }
    else { $q.Range.Font.Size = 12; $q.Alignment = 3; $q.SpaceAfter = 8; $q.LineSpacingRule = 1 } }
}
if ($a -eq 'word_format') {
  try { $w = $m::GetActiveObject('Word.Application') } catch { $w = New-Object -ComObject Word.Application }
  $w.Visible = $true
  $doc = @($w.Documents) | Where-Object { $_.Name -eq (Split-Path $d -Leaf) } | Select-Object -First 1
  if (-not $doc) { $doc = $w.Documents.Open($d) }
  pretty $doc
  if ($doc.Sections.Item(1).Footers.Item(1).PageNumbers.Count -eq 0) { $null = $doc.Sections.Item(1).Footers.Item(1).PageNumbers.Add() }
  $doc.Save(); $w.Activate(); 'I formatted that same document and saved it.'; exit }
if ($a -eq 'word_edit') {
  $j = ConvertFrom-Json $d
  try { $w = $m::GetActiveObject('Word.Application') } catch { $w = New-Object -ComObject Word.Application }
  $w.Visible = $true
  $doc = @($w.Documents) | Where-Object { $_.Name -eq (Split-Path $j.file -Leaf) } | Select-Object -First 1
  if (-not $doc) { $doc = $w.Documents.Open($j.file) }
  $did = @(); $i = 0; $nums = 'I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII','XIII','XIV','XV'
  foreach ($q in @($doc.Paragraphs)) {
    $style = [string]$q.Style.NameLocal; $head = $style -match 'Title|Heading'
    if ($head) { if ($j.underline) { $q.Range.Font.Underline = 1 }; if ($j.bold) { $q.Range.Font.Bold = $true }
      if ($j.roman -and $style -match 'Heading' -and $i -lt $nums.Count -and $q.Range.Text -notmatch '^[IVX]+\. ') { $t = $q.Range.Text -replace '^\d+[.)] *', ''; $r = $q.Range.Duplicate; $null = $r.MoveEnd(1, -1); $r.Text = $nums[$i] + '. ' + $t.Trim(); $i++ } }
    elseif ($j.justify) { $q.Alignment = 3 } }
  if ($j.italic) { foreach ($s in @($doc.Sentences)) { if ($s.Text -match 'for example|for instance|such as|e\.g\.') { $s.Font.Italic = $true } }; $did += 'italicised the examples' }
  if ($j.font) { $doc.Content.Font.Name = $j.font; $did += 'changed the font' }
  if ($j.watermark) { $h = $doc.Sections.Item(1).Headers.Item(1); $p = $h.Shapes.AddTextEffect(0, $j.watermark, 'Calibri', 60, 0, 0, 100, 300); $p.Fill.ForeColor.RGB = 12632256; $p.Fill.Transparency = 0.6; $p.Line.Visible = 0; $p.Rotation = 315; $p.RelativeHorizontalPosition = 0; $p.RelativeVerticalPosition = 0; $p.Left = -999995; $p.Top = -999995; $did += 'added a watermark' }
  if ($j.underline) { $did += 'underlined the titles' }; if ($j.bold) { $did += 'bolded the titles' }; if ($j.roman) { $did += 'numbered the headings in Roman numerals' }; if ($j.justify) { $did += 'justified the text' }
  $bad = @()
  if ($j.noWatermark) { foreach ($sec in @($doc.Sections)) { foreach ($k in 1..3) { $sh = $sec.Headers.Item($k).Shapes; for ($n = $sh.Count; $n -ge 1; $n--) { $sh.Item($n).Delete() } } }
    if ($doc.Sections.Item(1).Headers.Item(1).Shapes.Count) { $bad += 'remove the watermark' } else { $did += 'removed the watermark' } }
  if ($j.pageRoman) { foreach ($sec in @($doc.Sections)) { $ft = $sec.Footers.Item(1); if ($ft.PageNumbers.Count -eq 0) { $null = $ft.PageNumbers.Add() }; $ft.PageNumbers.NumberStyle = 2 }
    if ($doc.Sections.Item(1).Footers.Item(1).PageNumbers.NumberStyle -eq 2) { $did += 'changed the page numbers to Roman numerals' } else { $bad += 'change the page numbers' } }
  if ($j.margin) { $p = $doc.PageSetup; $p.TopMargin = 72; $p.BottomMargin = 72; $p.LeftMargin = 72; $p.RightMargin = 72
    if ([Math]::Round($p.LeftMargin) -eq 72) { $did += 'set one inch margins' } else { $bad += 'set the margins' } }
  if ($j.double) { $doc.Content.ParagraphFormat.LineSpacingRule = 2
    if ($doc.Paragraphs.Item(2).LineSpacingRule -eq 2) { $did += 'double spaced the lines' } else { $bad += 'double space the lines' } }
  $doc.Save(); $w.Activate(); "In the same document, I $($did -join ', ')." + $(if ($bad) { " I could not $($bad -join ' or ')." }); exit }
if ($a -eq 'excel_chart') {
  try { $x = $m::GetActiveObject('Excel.Application') } catch { $x = New-Object -ComObject Excel.Application }
  $x.Visible = $true
  $b = @($x.Workbooks) | Where-Object { $_.Name -eq (Split-Path $d -Leaf) } | Select-Object -First 1
  if (-not $b) { $b = $x.Workbooks.Open($d) }
  $s = $b.Worksheets.Item(1); $s.Activate(); $x.ActiveWindow.FreezePanes = $false; $x.ActiveWindow.Split = $false
  $u = $s.UsedRange; $rows = $u.Rows.Count; $cols = $u.Columns.Count
  $val = 0; $grade = 0
  for ($c = 2; $c -le $cols; $c++) { $h = [string]$s.Cells.Item(1, $c).Text
    if ($h -match 'average|mean|total|amount|contribution|sales') { $val = $c }
    if ($h -match '^grade') { $grade = $c }
    if (-not $val -and $s.Cells.Item(2, $c).Value2 -is [double]) { $first = $c; if (-not $pick) { $pick = $first } } }
  if (-not $val) { $val = $pick }
  if (-not $val) { 'FAILED: there are no numbers to chart'; exit }
  foreach ($o in @($s.ChartObjects())) { $o.Delete() }
  $left = $u.Left + $u.Width + 20
  $ch = $s.ChartObjects().Add($left, 20, 640, 320).Chart; $ch.ChartType = 51
  while ($ch.SeriesCollection().Count) { $ch.SeriesCollection(1).Delete() }
  $se = $ch.SeriesCollection().NewSeries(); $se.Name = [string]$s.Cells.Item(1, $val).Text
  $se.Values = $s.Range($s.Cells.Item(2, $val), $s.Cells.Item($rows, $val)); $se.XValues = $s.Range($s.Cells.Item(2, 1), $s.Cells.Item($rows, 1))
  $ch.HasTitle = $true; $ch.ChartTitle.Text = "$($se.Name) by $($s.Cells.Item(1, 1).Text)"
  $made = 1
  if ($grade) { $count = [ordered]@{}; for ($r = 2; $r -le $rows; $r++) { $g = [string]$s.Cells.Item($r, $grade).Text; $count[$g] = 1 + $count[$g] }
    $p = $s.ChartObjects().Add($left, 360, 420, 300).Chart; $p.ChartType = 5
    while ($p.SeriesCollection().Count) { $p.SeriesCollection(1).Delete() }
    $se = $p.SeriesCollection().NewSeries(); $se.XValues = [object[]]@($count.Keys); $se.Values = [object[]]@($count.Values); $se.HasDataLabels = $true
    $p.HasTitle = $true; $p.ChartTitle.Text = 'Students per grade'; $made = 2 }
  $b.Save(); "I added $made chart(s) to the same workbook, to the right of your data."; exit }
if ($a -eq 'word_new' -or $a -eq 'excel_table') {
  $j = ConvertFrom-Json $d; $dir = [Environment]::GetFolderPath('MyDocuments'); $ext = if ($a -eq 'word_new') { 'docx' } else { 'xlsx' }
  $file = "$dir\\$($j.name).$ext"; if (Test-Path $file) { "FAILED: $($j.name).$ext already exists. Say what to change in it, or give a new name"; exit }
  if ($a -eq 'word_new') {
    try { $w = $m::GetActiveObject('Word.Application') } catch { $w = New-Object -ComObject Word.Application }
    $w.Visible = $true; $doc = $w.Documents.Add(); $doc.Content.Text = ($j.text -replace '\\r?\\n', [char]13); 
    pretty $doc
    $sec = $doc.Sections.Item(1); $null = $sec.Footers.Item(1).PageNumbers.Add()
    if ($j.mark) { $m2 = $sec.Headers.Item(1).Shapes.AddTextEffect(0, $j.mark, 'Calibri', 60, 0, 0, 100, 300); $m2.Fill.ForeColor.RGB = 12632256; $m2.Fill.Transparency = 0.6; $m2.Line.Visible = 0; $m2.Rotation = 315; $m2.RelativeHorizontalPosition = 0; $m2.RelativeVerticalPosition = 0; $m2.Left = -999995; $m2.Top = -999995 }
    $doc.SaveAs2($file, 16); $w.Activate()
    "Saved and opened $file with $($doc.ComputeStatistics(0)) words" }
  else {
    try { $x = $m::GetActiveObject('Excel.Application') } catch { $x = New-Object -ComObject Excel.Application }
    $x.Visible = $true; $book = $x.Workbooks.Add(); $s = $book.ActiveSheet; $r = 0
    foreach ($row in $j.rows) { $r++; $c = 0; foreach ($v in $row) { $c++; $s.Cells.Item($r, $c).Formula = [string]$v } }
    $h = $s.UsedRange.Rows.Item(1); $h.Font.Bold = $true; $h.Font.Color = 16777215; $h.Interior.Color = 8210719; $s.UsedRange.Borders.LineStyle = 1; $s.PageSetup.CenterFooter = 'Page &P of &N'; $null = $s.UsedRange.Columns.AutoFit(); $book.SaveAs($file, 51); "Saved and opened $file with $r rows" }
  exit }
if ($a -like 'word*') { $doc = $m::GetActiveObject('Word.Application').ActiveDocument
  if ($a -eq 'word_replace') { foreach ($p in (ConvertFrom-Json $d)) { $null = $doc.Content.Find.Execute($p[0], $true, $false, $false, $false, $false, $true, 1, $false, $p[1], 2) }; 'Replaced' } else { $doc.Content.Text }; exit }
try { $x = $m::GetActiveObject('Excel.Application') } catch { $x = New-Object -ComObject Excel.Application }
$x.Visible = $true
if ($a -eq 'excel_new' -or -not $x.ActiveWorkbook) { $null = $x.Workbooks.Add() }
$s = $x.ActiveSheet
if ($a -eq 'excel_write') { foreach ($p in (ConvertFrom-Json $d)) { $s.Range($p[0]).Formula = [string]$p[1] } }
if ($a -eq 'excel_select') { $s.Range($d).Select() | Out-Null }
if ($a -eq 'excel_save') { $x.ActiveWorkbook.SaveAs([Environment]::GetFolderPath('MyDocuments') + '\' + $d) }
"Workbook $($x.ActiveWorkbook.Name)"
foreach ($c in $s.UsedRange.Cells) { if ($c.Formula -ne '') { "$($c.Address(0,0))=$($c.Formula)" + $(if ($c.HasFormula) { " shows $($c.Text)" }) } }`, { ZA: action, ZD: data || '' });
// Windows refuses to switch windows for a background app unless a key (Alt) was just pressed
const windowDo = (handle, action) => ps(`
$h = [IntPtr][long]$env:ZH
if ($env:ZW -eq 'minimize') { [Z.U]::ShowWindow($h, 6) | Out-Null; Start-Sleep -Milliseconds 200; if ([Z.U]::IsIconic($h)) { 'ok' }; exit }
[Z.U]::keybd_event(18,0,0,0); [Z.U]::keybd_event(18,0,2,0)
if ($env:ZW -eq 'maximize') { [Z.U]::ShowWindow($h, 3) | Out-Null } elseif ($env:ZW -eq 'restore' -or [Z.U]::IsIconic($h)) { [Z.U]::ShowWindow($h, 9) | Out-Null }
[Z.U]::SetForegroundWindow($h) | Out-Null; Start-Sleep -Milliseconds 300
if ([Z.U]::GetForegroundWindow() -eq $h) { 'ok' }`, { ZH: String(handle), ZW: action });
module.exports = { live, keys, windowDo, read, find, click, tap, press, KEYS, type, office, style };
