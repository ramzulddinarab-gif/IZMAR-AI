// Files and Office documents: every change is made directly, then checked
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const SCRIPT = `
$ErrorActionPreference = 'Stop'
$none = [Type]::Missing
function rgb($h) { $h = $h.TrimStart('#'); [Convert]::ToInt32($h.Substring(4,2) + $h.Substring(2,2) + $h.Substring(0,2), 16) }
function step($t) { [Console]::Out.WriteLine("STEP: $t"); [Console]::Out.Flush() }
function app($id) { try { [Runtime.InteropServices.Marshal]::GetActiveObject($id) } catch { New-Object -ComObject $id } }
try {
$p = $env:ZP; $a = $env:ZA; $kind = $env:ZK; $new = $a -eq 'create'
$j = $null; if ($env:ZD) { $j = ConvertFrom-Json $env:ZD }
$pdf = if ($p) { [IO.Path]::ChangeExtension($p, 'pdf') }
if ($a -eq 'pdf' -and (Test-Path -LiteralPath $pdf)) { throw "There is already a file at $pdf" }

step "Starting $kind"
if ($kind -eq 'access') {
  $x = New-Object -ComObject Access.Application
  try {
    if ($new) { $x.NewCurrentDatabase($p) } else { $x.OpenCurrentDatabase($p) }
    $db = $x.CurrentProject.Connection
    foreach ($i in $j) { $q = [string]$i.sql; step $i.say
      if ($i.query) { $null = $db.Execute("CREATE VIEW [$($i.query)] AS $q") }
      elseif ($q -match '^\\s*select') { $rs = $db.Execute($q); $n = 0
        while (-not $rs.EOF -and $n -lt 50) { $line = for ($f = 0; $f -lt $rs.Fields.Count; $f++) { "$($rs.Fields.Item($f).Name)=$($rs.Fields.Item($f).Value)" }; $line -join ', '; $rs.MoveNext(); $n++ }
        "$n records" }
      else { $null = $db.Execute($q) } }
    'SUMMARY: database tables: ' + (($x.CurrentData.AllTables | ? { $_.Name -notlike 'MSys*' } | % { "$($_.Name) with $($db.Execute("SELECT COUNT(*) FROM [$($_.Name)]").Fields.Item(0).Value) records" }) -join ', ')
  } finally { $x.Quit() }
  if ($new) { Start-Process $p }
}
elseif ($kind -eq 'word') {
  $x = app 'Word.Application'; $x.Visible = $true
  $doc = if ($new) { $x.Documents.Add() } elseif ($p) { $x.Documents.Open($p) } else { $x.ActiveDocument }
  if ($new -and $j) { $doc.Content.Text = [string]$j }
  if ($a -eq 'append') { $doc.Content.InsertAfter([string][char]13 + [string]$j) }
  if ($a -eq 'replace') { foreach ($r in $j) { if (-not $doc.Content.Find.Execute($r[0], $true, $false, $false, $false, $false, $true, 1, $false, $r[1], 2)) { "Not found: $($r[0])" } } }
  if ($a -eq 'format') {
    $ranges = @()
    if ($j.find) { $r = $doc.Content; while ($r.Find.Execute($j.find) -and $ranges.Count -lt 100) { $ranges += $r.Duplicate; $r.Collapse(0) }; if (-not $ranges.Count) { throw "Could not find $($j.find)" } }
    else { $ranges = @($doc.Content) }
    foreach ($r in $ranges) {
      if ($j.style) { $r.Style = [string]$j.style }
      if ($null -ne $j.bold) { $r.Font.Bold = [int][bool]$j.bold }
      if ($null -ne $j.italic) { $r.Font.Italic = [int][bool]$j.italic }
      if ($null -ne $j.underline) { $r.Font.Underline = [int][bool]$j.underline }
      if ($j.size) { $r.Font.Size = $j.size }
      if ($j.font) { $r.Font.Name = $j.font }
      if ($j.color) { $r.Font.Color = rgb $j.color }
      if ($j.align) { $r.ParagraphFormat.Alignment = @{ left = 0; center = 1; right = 2; justify = 3 }[[string]$j.align] } } }
  if ($a -eq 'table') { $doc.Content.InsertParagraphAfter(); $r = $doc.Content; $r.Collapse(0)
    $t = $doc.Tables.Add($r, $j.Count, $j[0].Count); $t.Borders.Enable = 1
    for ($i = 0; $i -lt $j.Count; $i++) { for ($k = 0; $k -lt $j[0].Count; $k++) { $t.Cell($i+1, $k+1).Range.Text = [string]$j[$i][$k] } } }
  if ($a -eq 'picture') { $doc.Content.InsertParagraphAfter(); $r = $doc.Content; $r.Collapse(0); $null = $doc.InlineShapes.AddPicture([string]$j.file, $false, $true, $r) }
  if ($a -eq 'pdf') { $doc.ExportAsFixedFormat($pdf, 17) }
  elseif ($new) { $doc.SaveAs2($p, 16) } elseif ($a -ne 'read') { if ($doc.Path) { $doc.Save() } else { 'Changed, but this document has never been saved' } }
  if ($a -eq 'read') { $doc.Content.Text }
  if ($a -ne 'read') { "SUMMARY: $($doc.Name) has $($doc.ComputeStatistics(0)) words" }
  "$($doc.Name): $($doc.ComputeStatistics(0)) words"; $x.Activate()
}
elseif ($kind -eq 'excel') {
  $x = app 'Excel.Application'; $x.Visible = $true
  $book = if ($new) { $x.Workbooks.Add() } elseif ($p) { $o = $null; foreach ($w in $x.Workbooks) { if ($w.Name -eq (Split-Path $p -Leaf)) { $o = $w } }; if ($o) { $o } else { $x.Workbooks.Open($p) } } else { $x.ActiveWorkbook }
  $s = $book.ActiveSheet
  if ($new -and $j) { $n = 0; foreach ($sheet in $j.sheets) { $n++
      if ($n -gt $book.Worksheets.Count) { $null = $book.Worksheets.Add($none, $book.Worksheets.Item($book.Worksheets.Count)) }
      $w = $book.Worksheets.Item($n); if ($sheet.name) { $w.Name = [string]$sheet.name }
      step "Writing sheet $($w.Name)"
      $r = 0; foreach ($row in $sheet.rows) { $r++; $c = 0; foreach ($v in $row) { $c++; $w.Cells.Item($r, $c).Formula = [string]$v } }
      $null = $w.UsedRange.Columns.AutoFit() }
    $s = $book.Worksheets.Item(1); $s.Activate() }
  if ($a -eq 'write') { step 'Writing cells and formulas'; foreach ($c in $j) { $at = [string]$c[0]; $w = $s
      if ($at.Contains('!')) { $w = $book.Worksheets.Item($at.Split('!')[0].Trim("'")); $at = $at.Split('!')[1] }
      if (-not ($w.Range($at).HasFormula -eq $true -and [string]$c[1] -notlike '=*')) { $w.Range($at).Formula = [string]$c[1] } } }
  if ($a -eq 'select') { $s.Range([string]$j).Select() | Out-Null }
  if ($a -eq 'format') { if ($j.range) { $r = $s.Range((@($j.range) -join ':')) } else { $r = $s.UsedRange }
    if ($null -ne $j.bold) { $r.Font.Bold = [bool]$j.bold }
    if ($j.size) { $r.Font.Size = $j.size }
    if ($j.color) { $r.Font.Color = rgb $j.color }
    if ($j.fill) { $r.Interior.Color = rgb $j.fill }
    if ($j.number) { $r.NumberFormat = [string]$j.number }
    if ($j.borders) { $r.Borders.LineStyle = 1 } }
  if ($a -eq 'sort') { $r = if ($j.range) { $s.Range($j.range) } else { $s.UsedRange }
    $order = if ($j.descending) { 2 } else { 1 }
    $null = $r.Sort($r.Columns.Item([int]$j.column), $order, $none, $none, 1, $none, 1, 1) }
  if ($a -eq 'filter') { $r = if ($j.range) { $s.Range($j.range) } else { $s.UsedRange }; $null = $r.AutoFilter([int]$j.column, [string]$j.value) }
  if ($a -eq 'chart') { $r = if ($j.range) { $s.Range($j.range) } else { $s.UsedRange }
    $ch = $s.ChartObjects().Add($s.UsedRange.Left + $s.UsedRange.Width + 20, 20, 420, 260).Chart
    $ch.SetSourceData($r); $ch.ChartType = @{ column = 51; bar = 57; line = 4; pie = 5 }[$(if ($j.type) { [string]$j.type } else { 'column' })]
    if ($j.title) { $ch.HasTitle = $true; $ch.ChartTitle.Text = [string]$j.title } }
  if ($a -ne 'read' -and $a -ne 'pdf') { $null = $s.UsedRange.Columns.AutoFit() }
  if ($a -eq 'pdf') { $book.ExportAsFixedFormat(0, $pdf) }
  elseif ($new) { $book.SaveAs($p, 51) } elseif ($a -ne 'read' -and $a -ne 'select') { if ($book.Path) { $book.Save() } else { 'Changed, but this workbook has never been saved' } }
  if ($a -ne 'read') { foreach ($w in $book.Worksheets) { $u = $w.UsedRange; $f = 0; foreach ($c in $u.Cells) { if ($c.HasFormula) { $f++ } }
      "SUMMARY: sheet $($w.Name) has $($u.Rows.Count) rows including headings, $f formulas, $($w.ChartObjects().Count) charts" } }
  "Workbook $($book.Name)"
  foreach ($c in $s.UsedRange.Cells) { if ($c.Formula -ne '') { "$($c.Address(0,0))=$($c.Formula)" + $(if ($c.HasFormula) { " shows $($c.Text)" }) } }
}
else {
  $x = app 'PowerPoint.Application'; $x.Visible = -1
  $deck = if ($new) { $x.Presentations.Add(-1) } elseif ($p) { $x.Presentations.Open($p) } else { $x.ActivePresentation }
  if ($new -or $a -eq 'add_slide') { foreach ($d in $j) { step "Adding slide: $($d.title)" $sl = $deck.Slides.Add($deck.Slides.Count + 1, 2)
      $sl.Shapes.Item(1).TextFrame.TextRange.Text = [string]$d.title
      $sl.Shapes.Item(2).TextFrame.TextRange.Text = (@($d.bullets) -join [string][char]13) } }
  if ($a -eq 'set_text') { $sl = $deck.Slides.Item([int]$j.slide)
    if ($j.title) { $sl.Shapes.Item(1).TextFrame.TextRange.Text = [string]$j.title }
    if ($j.bullets) { $sl.Shapes.Item(2).TextFrame.TextRange.Text = (@($j.bullets) -join [string][char]13) } }
  if ($a -eq 'design') { foreach ($sl in $deck.Slides) {
      if ($j.background) { $sl.FollowMasterBackground = 0; $sl.Background.Fill.Solid(); $sl.Background.Fill.ForeColor.RGB = rgb $j.background }
      foreach ($sh in $sl.Shapes) { if ($sh.HasTextFrame) { if ($j.color) { $sh.TextFrame.TextRange.Font.Color.RGB = rgb $j.color }; if ($j.font) { $sh.TextFrame.TextRange.Font.Name = [string]$j.font } } } } }
  if ($a -eq 'picture') { $null = $deck.Slides.Item([int]$j.slide).Shapes.AddPicture([string]$j.file, 0, -1, 420, 150, 260) }
  if ($a -eq 'pdf') { $deck.SaveCopyAs($pdf, 32) }
  elseif ($new) { $deck.SaveAs($p, 24) } elseif ($a -ne 'read') { if ($deck.Path) { $deck.Save() } else { 'Changed, but this presentation has never been saved' } }
  if ($a -ne 'read') { "SUMMARY: $($deck.Name) has $($deck.Slides.Count) slides" }
  "$($deck.Name): $($deck.Slides.Count) slides"
  foreach ($sl in $deck.Slides) { "Slide $($sl.SlideIndex): " + (($sl.Shapes | ? { $_.HasTextFrame } | % { $_.TextFrame.TextRange.Text }) -join ' / ') }
}
if ($a -eq 'pdf') { "PDF saved: $pdf" }
} catch { "FAILED: $($_.Exception.Message)" }`;

const ps = (env, onStep) => new Promise((res) => { const child = execFile('powershell',
  ['-NoProfile', '-STA', '-NonInteractive', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')],
  { env: { ...process.env, ...env }, windowsHide: true, timeout: 90000, maxBuffer: 5e6 },
  (e, out) => res(e ? 'FAILED: Office did not respond. Check for an open dialog box.' : out.replace(/^STEP: .*\r?\n/gm, '').trim()));
  child.stdout.on('data', (d) => { for (const m of String(d).matchAll(/^STEP: (.+?)\r?$/gm)) onStep?.(m[1]); });
});

const KINDS = { doc: 'word', docx: 'word', xls: 'excel', xlsx: 'excel', xlsm: 'excel', csv: 'excel', ppt: 'powerpoint', pptx: 'powerpoint', accdb: 'access' };
const ACTIONS = {
  word: 'create read replace append format table picture pdf',
  excel: 'create read write select format sort filter chart pdf',
  powerpoint: 'create read add_slide set_text design picture pdf',
  access: 'create sql',
};

// Turn the AI's table descriptions into the exact commands Office needs
const clean = (n) => String(n).replace(/[\[\]`.!]/g, '').trim();
const sqlType = (t = '') => /auto/i.test(t) ? 'COUNTER PRIMARY KEY' : /curr|money/i.test(t) ? 'CURRENCY' : /date|time/i.test(t) ? 'DATETIME'
  : /yes|bool/i.test(t) ? 'BIT' : /int|num|double|decimal|percent/i.test(t) ? 'DOUBLE' : 'TEXT(255)';
const value = (v) => v === null || v === undefined || v === '' ? 'NULL' : typeof v === 'number' ? String(v) : typeof v === 'boolean' ? (v ? '-1' : '0')
  : /^\d{4}-\d\d-\d\d$/.test(v) ? `#${v}#` : `'${String(v).replace(/'/g, "''")}'`;

function accessSteps(d) {
  if (!d) return [];
  if (!d.tables) return [].concat(d).map((q) => (typeof q === 'string' ? { say: 'Running a database command', sql: q } : q));
  const steps = [];
  for (const t of d.tables) {
    const cols = t.columns.map((c) => (typeof c === 'string' ? { name: c } : c));
    steps.push({ say: `Creating the ${t.name} table`, sql: `CREATE TABLE [${clean(t.name)}] (${cols.map((c) => `[${clean(c.name)}] ${sqlType(c.type)}`).join(', ')})` });
    (t.rows || []).forEach((row, i) => {
      const open = cols.filter((c) => !/auto/i.test(c.type));
      const names = Array.isArray(row) ? (row.length === cols.length ? cols : open).map((c) => c.name) : Object.keys(row);
      steps.push({ say: `Adding record ${i + 1} of ${t.rows.length} to ${t.name}`,
        sql: `INSERT INTO [${clean(t.name)}] (${names.map((n) => `[${clean(n)}]`).join(', ')}) VALUES (${(Array.isArray(row) ? row : Object.values(row)).map(value).join(', ')})` });
    });
  }
  for (const q of d.queries || []) steps.push({ say: `Saving the ${q.name} query`, query: clean(q.name), sql: q.sql });
  return steps;
}
const isCell = (p) => Array.isArray(p) && p.length === 2 && /^('?[^!]+'?!)?\$?[A-Z]{1,3}\$?\d+(:\$?[A-Z]{1,3}\$?\d+)?$/.test(p[0]);
const column = (i) => (i >= 26 ? column(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
// A "Balance" column is always a formula, never a typed number
function formulas(rows) {
  const head = (rows?.[0] || []).map((h) => String(h).toLowerCase());
  const at = (w) => head.findIndex((h) => h.startsWith(w));
  const b = at('balance'), dep = at('deposit'), wd = at('withdr');
  if (b < 0 || dep < 0 || wd < 0) return rows;
  const loan = head.indexOf('loan'), paid = at('repay');
  return rows.map((r, i) => {
    if (!i) return r;
    const c = (n) => column(n) + (i + 1), out = [...r];
    out[b] = `=${c(dep)}-${c(wd)}${loan >= 0 ? '+' + c(loan) : ''}${paid >= 0 ? '-' + c(paid) : ''}`;
    return out;
  });
}
function excelData(action, d) {
  if (action === 'create' && d) return { sheets: (d.sheets || [{ rows: d }]).map((s) => ({ ...s, rows: formulas(s.rows) })) };
  if (action === 'write' && d && !d.every(isCell)) d = formulas(d);
  if (action === 'create' && d) return d.sheets ? d : { sheets: [{ rows: d }] };
  // Rows sent to "write" start at A1
  if (action === 'write' && d && !d.every(isCell)) return d.flatMap((row, r) => row.map((v, c) => [column(c) + (r + 1), v]));
  return d;
}

module.exports = function fileTools({ safePath, confirm, backupDir, remember, onStep }) {
  async function office({ path: p, app: name, action, data }) {
    if (!p && action === 'create') { const ext = { word: 'docx', excel: 'xlsx', powerpoint: 'pptx' }[String(name || '').toLowerCase()]; if (ext) p = `Documents/New ${name} file.${ext}`; }
    let full = p ? safePath(p) : '';
    const kind = full ? KINDS[path.extname(full).slice(1).toLowerCase()] : String(name || '').toLowerCase();
    if (!ACTIONS[kind]) return 'FAILED: give a Word, Excel, PowerPoint or Access file';
    if (!ACTIONS[kind].split(' ').includes(action)) return `FAILED: ${kind} actions are ${ACTIONS[kind]}`;
    if (action === 'create') {
      if (!full) return 'FAILED: a path is needed for a new file';
      if (!/\.(docx|xlsx|pptx|accdb)$/i.test(full)) return 'FAILED: new files must end in docx, xlsx, pptx or accdb';
      if (fs.existsSync(full)) return `FAILED: ${full} already exists`;
      fs.mkdirSync(path.dirname(full), { recursive: true });
    } else if (full && !fs.existsSync(full)) return 'FAILED: no file there. Use find_files to get the real path.';
    else if (!full && kind === 'access') return 'FAILED: give the database path';
    let json = typeof data === 'string' ? data : data === undefined ? '' : JSON.stringify(data);
    if (json && !/^\s*[[{"]/.test(json)) json = JSON.stringify(json); // plain text
    if (json) { try { JSON.parse(json); } catch { return 'FAILED: data was not valid JSON'; } }
    let steps;
    if (json && kind === 'excel') json = JSON.stringify(excelData(action, JSON.parse(json)));
    if (json && kind === 'access') {
      try { const d = JSON.parse(json); steps = accessSteps(typeof d === 'string' ? [d] : d); } catch (e) { return 'FAILED: the table description was wrong: ' + e.message; }
      json = JSON.stringify(steps);
    }
    const run = async () => {
      // Keep a copy of the old version before changing it
      if (full && !['create', 'read', 'pdf', 'select'].includes(action)) {
        fs.mkdirSync(backupDir(), { recursive: true });
        fs.copyFileSync(full, path.join(backupDir(), `${Date.now()} ${path.basename(full)}`));
      }
      const out = await ps({ ZP: full, ZK: kind, ZA: action, ZD: json }, onStep);
      if (/^FAILED/m.test(out)) {
        if (action === 'create') { try { fs.rmSync(full, { force: true }); } catch {} } // no half-made files
        return out.slice(out.indexOf('FAILED'));
      }
      if (action === 'create') { if (!fs.existsSync(full)) return 'FAILED: the file was not created'; remember(full); }
      return (full ? `File: ${full}\n` : '') + out;
    };
    // Removing records or tables needs a spoken yes
    if (steps?.some((s) => /^\s*(delete|drop|alter|truncate)\b/i.test(s.sql))) return confirm(`remove data from ${path.basename(full)}?`, run);
    return run();
  }

  // Folders and whole files. Nothing is ever overwritten.
  async function manage({ action, path: p, to }) {
    const from = safePath(p || '');
    if (action === 'create_folder') { fs.mkdirSync(from, { recursive: true }); return 'Folder ready: ' + from; }
    if (!fs.existsSync(from)) return 'FAILED: nothing there. Use find_files to get the real path.';
    if (action === 'list') return fs.readdirSync(from).join(', ') || 'The folder is empty';
    if (!['rename', 'copy', 'move'].includes(action)) return 'FAILED: actions are create_folder, list, rename, copy, move';
    if (!to) return 'FAILED: say the new name or place';
    let target = action === 'rename' ? path.join(path.dirname(from), path.basename(to)) : safePath(to);
    if (action === 'rename' && !path.extname(target) && fs.statSync(from).isFile()) target += path.extname(from);
    if (action !== 'rename' && fs.existsSync(target) && fs.statSync(target).isDirectory()) target = path.join(target, path.basename(from));
    if (fs.existsSync(target) && target.toLowerCase() !== from.toLowerCase()) return `FAILED: ${target} already exists`;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (action === 'copy') fs.cpSync(from, target, { recursive: true });
    else {
      try { fs.renameSync(from, target); }
      catch (e) { if (e.code !== 'EXDEV') throw e; fs.cpSync(from, target, { recursive: true }); fs.rmSync(from, { recursive: true }); }
    }
    return fs.existsSync(target) ? `Done: ${action} to ${target}` : 'FAILED: it did not work';
  }
  return { office, manage };
};
