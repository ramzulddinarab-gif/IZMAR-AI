const { app, shell, clipboard, Notification } = require('electron');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const system = require('./system');
const capture = require('./capture');

const SITES = { youtube: 'https://youtube.com', gmail: 'https://mail.google.com', whatsapp: 'https://web.whatsapp.com',
  google: 'https://google.com', facebook: 'https://facebook.com', github: 'https://github.com' };
const FOLDERS = ['downloads', 'documents', 'pictures', 'desktop', 'music', 'videos'];
// Short names and common mishearings
const ALIASES = { 'microsoft word': 'word', 'microsoft excel': 'excel', 'microsoft powerpoint': 'powerpoint', 'vs code': 'visual studio code', 'vscode': 'visual studio code', 'v s code': 'visual studio code',
  'vps code': 'visual studio code', 'bs code': 'visual studio code', chrome: 'google chrome', cmd: 'command prompt',
  word: 'word', 'note pad': 'notepad', calc: 'calculator', store: 'microsoft store' };

const clean = (t) => t.toLowerCase().replace(/[^a-z0-9. ]/g, ' ').replace(/\.(?![a-z0-9])/g, ' ').replace(/\s+/g, ' ').trim();
const squash = (t) => t.replace(/ /g, '');

function distance(a, b) {
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1]));
    row = next;
  }
  return row[b.length];
}

// Best match for a spoken name in a list of { name, ... }
function best(spoken, list) {
  const want = ALIASES[spoken] || spoken;
  let pick = null, score = 0;
  for (const item of list) {
    const n = clean(item.name), words = n.split(' ');
    let s = 0;
    if (squash(n) === squash(want)) s = 100;
    else if (words.map((w) => w[0]).join('') === squash(want) && want.length > 1) s = 80;
    else if (want.length > 2 && want.split(' ').every((w) => words.includes(w))) s = 70 - words.length;
    else if (want.length > 3 && n.includes(want)) s = 60 - words.length;
    else {
      const d = distance(squash(n), squash(want)) / Math.max(squash(n).length, squash(want).length);
      if (d <= 0.3) s = 50 - d * 50;
      else if (want.length >= 5 && words.some((w) => w.length >= 5 && distance(w, want) <= 1)) s = 30 - words.length;
    }
    if (s > score && !/uninstall/.test(n)) { pick = item; score = s; }
  }
  return pick;
}

let apps = [];
async function loadApps() {
  try { apps = (await system.startApps()).map((a) => ({ name: a.Name, id: a.AppID })); }
  catch (e) { console.log('Could not list apps:', e.message); }
  console.log('Apps found:', apps.length);
  return apps.map((a) => a.name);
}

// Look through the personal folders for a file or folder with that name
async function findFile(spoken) {
  const roots = [...FOLDERS.map((f) => app.getPath(f)), process.env.OneDrive].filter(Boolean);
  const found = [], queue = roots.map((r) => [r, 0]);
  while (queue.length && found.length < 20000) {
    const [dir, depth] = queue.shift();
    let entries = [];
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch {}
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const full = path.join(dir, e.name);
      found.push({ name: e.isDirectory() ? e.name : path.parse(e.name).name, full });
      if (e.isDirectory() && depth < 4) queue.push([full, depth + 1]);
    }
  }
  return best(spoken, found);
}

let fresh = false; // true only when a new tab was asked for
async function openOne(url, fallback = () => shell.openExternal(url), newTab = fresh) {
  const host = new URL(url).hostname.replace(/^(www|open|web)\./, '');
  const name = host === 'mail.google.com' ? 'Gmail' : host.split('.')[0];
  if (!newTab && await system.reuseTab(name, url).catch(() => false)) return;
  await fallback();
}
const inChrome = (url) => openOne(url, () => execFile('cmd', ['/c', 'start', '', 'chrome', url]));
// Never run programs or scripts just because a file name sounded right
const UNSAFE = /\.(exe|bat|cmd|com|msi|ps1|vbs|js|scr|reg|lnk)$/i;

// "to zero", "to max", "to 40 percent" mean an exact level
function level(cmd) {
  if (/\b(zero|silent|minimum|min|0)\b/.test(cmd)) return 0;
  if (/\b(max|maximum|full|hundred|100)\b/.test(cmd)) return 100;
  if (/\bhalf\b/.test(cmd)) return 50;
  const n = cmd.match(/\b(\d{1,3})\b/)?.[1];
  return n === undefined ? null : Math.min(100, Number(n));
}

const PAGES = { bluetooth: 'bluetooth', 'wi fi': 'network-wifi', wifi: 'network-wifi', display: 'display', sound: 'sound', battery: 'batterysaver', update: 'windowsupdate' };
const PROCESS = { 'vs code': 'code', 'visual studio code': 'code', 'google chrome': 'chrome', cmd: 'cmd', 'command prompt': 'cmd', word: 'winword', edge: 'msedge' };

async function closeApp(name) {
  name = name.replace(/ (?:in|on|from) (?:google )?(?:chrome|edge|brave)$/, '').replace(/ (?:tab|window)s?$/, '');
  const browser = /^(all )?(google chrome|chrome|edge|microsoft edge|brave)( tabs?| windows?)?$/.test(name);
  const site = name.replace(/\b(all|the|tabs?|websites?|sites?|pages?|of|for)\b/g, '').replace(/\s+/g, ' ').trim();
  if (!browser && site && !/explorer|folder/.test(name)) {
    const n = await system.closeTabs(site);
    if (n) return `Closed ${n} ${site} tab${n > 1 ? 's' : ''}`;
  }
  // ZENTRIX itself and the cmd window running it are never closed
  const open = (await system.windows()).filter((w) => !/electron|zentrix/i.test(w.proc) && !(/^(cmd|WindowsTerminal|powershell)$/i.test(w.proc) && /npm|zentrix/i.test(w.title)) && w.cls !== 'Progman' && (/explorer|folder/.test(name) || w.cls !== 'CabinetWClass') && (browser || !/^(chrome|msedge|brave)$/i.test(w.proc)));
  let match;
  const explorer = /^(windows )?(file )?explorer$|^folders?$/.test(name);
  if (explorer) match = open.filter((w) => w.cls === 'CabinetWClass');
  else {
    const want = squash(PROCESS[name] || name);
    const names = (w) => [w.proc, w.title, w.title.split(' - ').pop()].map((t) => squash(clean(t)));
    match = open.filter((w) => names(w).includes(want));
    if (!match.length) {
      // Allow for mishearing, but only among windows that are open
      const scored = open.map((w) => [Math.min(...names(w).map((n) => distance(n, want) / Math.max(n.length, want.length))), w]).sort((x, y) => x[0] - y[0]);
      if (scored.length && scored[0][0] <= 0.25) match = open.filter((w) => w.proc === scored[0][1].proc && w.title === scored[0][1].title);
    }
  }
  if (!match.length) return `I don’t see ${name} open`;
  await system.closeWindows(match.map((w) => w.h));
  // Only say it closed after checking that the windows are gone
  const asked = new Set(match.map((w) => w.h));
  const stillOpen = async () => {
    await new Promise((r) => setTimeout(r, 900));
    return (await system.windows()).filter((w) => asked.has(w.h));
  };
  let left = await stillOpen();
  if (left.length && explorer) { await system.closeExplorer(); left = await stillOpen(); }
  const label = explorer ? 'File Explorer' : (match[0].title.split(' - ').pop() || name).replace(/[\u200b\u200e]/g, '');
  return left.length ? `I couldn’t close ${label}, it is still open` : 'Closed ' + label;
}

async function device(cmd, text) {
  const asking = /^(how|what|where|why)\b/.test(cmd);
  if (!asking && /\b(stop|end|finish)( the| my)?( screen)? ?record/.test(cmd)) {
    const file = await capture.stop();
    return file ? { say: 'Recording saved in Videos, Screen Recordings', file } : 'I’m not recording right now';
  }
  if (!asking && /\b(screen ?record|record(ing)? (my |the )?screen|start (a |the )?(screen )?record)/.test(cmd))
    return (await capture.start()) ? 'Recording your screen. Say stop recording when you’re done' : 'I’m already recording';
  if (!asking && /screen ?shot/.test(cmd)) {
    const file = await capture.screenshot();
    return { say: 'Screenshot saved in Pictures, Screenshots', file };
  }
  const typed = text.match(/^\W*(?:type|write down)\s+(.+)$/i)?.[1];
  if (typed) { clipboard.writeText(typed); await system.paste(); return 'Typed it'; }

  const page = cmd.match(/^(?:open )?(bluetooth|wi fi|wifi|display|sound|battery|update) settings$/)?.[1];
  if (page) { await shell.openExternal('ms-settings:' + PAGES[page]); return 'Opening settings'; }

  const off = /\b(off|disable)\b/.test(cmd);
  const on = /\b(turn|switch)\b.*\bon\b|\benable\b/.test(cmd);
  const kind = /blue ?tooth/.test(cmd) ? 'Bluetooth' : /wi ?fi/.test(cmd) ? 'WiFi' : null;
  if (kind && (on || off)) { await system.radio(kind, !off); return `${kind} ${off ? 'off' : 'on'}`; }

  if (/\b(un)?mute\b/.test(cmd)) { await system.keys(173); return 'Toggled mute'; }
  const sound = /volume|louder|quieter/.test(cmd);
  if (sound || /brightness/.test(cmd)) {
    const down = /down|lower|decrease|reduce|quieter|dim/.test(cmd);
    const amount = level(cmd);
    // "by 20" moves from where you are. "to 20" sets exactly 20.
    const change = /\bby\b/.test(cmd) && amount !== null ? { by: down ? -amount : amount }
      : amount !== null ? { to: amount } : { by: down ? -10 : 10 };
    const now = await (sound ? system.volume : system.brightness)(change);
    return `${sound ? 'Volume' : 'Brightness'} ${now}%`;
  }
  if (/\b(which|what)\b.*\b(app|application|window|program)\b|where am i/.test(cmd)) {
    const w = await system.active();
    return w ? `You’re in ${w.title.split(' - ').pop()}` : 'You’re on the desktop';
  }
  if (/notification (bar|panel|cent)/.test(cmd)) { await shell.openExternal('ms-actioncenter:'); return 'Notifications'; }
  if (/^(pause|resume|play|stop)( the)?( music| video| song)?$/.test(cmd)) { await system.keys(179); return 'Play / pause'; }
  if (/^(next|skip)( the)?( song| track| video)?$/.test(cmd)) { await system.keys(176); return 'Next'; }
  if (/^previous( song| track| video)?$/.test(cmd)) { await system.keys(177); return 'Previous'; }
  if (/show (the |my )?desktop|minimi[sz]e (all|everything)/.test(cmd)) { await system.showDesktop(); return 'Desktop'; }
  if (/\btime\b/.test(cmd) && /^(what|tell)/.test(cmd)) return 'It’s ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (/\b(date|day is it|today s date)\b/.test(cmd) && /^(what|tell)/.test(cmd)) return new Date().toDateString();
  if (/\bbattery\b/.test(cmd) && /^(what|tell|how|check)/.test(cmd)) return `Battery ${await system.battery()}%`;
  const timer = cmd.match(/timer (?:for )?(\d+) (second|minute|hour)/);
  if (timer) {
    const ms = timer[1] * { second: 1000, minute: 60000, hour: 3600000 }[timer[2]];
    setTimeout(() => { shell.beep(); new Notification({ title: 'ZENTRIX', body: 'Your timer is done' }).show(); }, ms);
    return `Timer set for ${timer[1]} ${timer[2]}s`;
  }
  if (/^lock (?:the |my )?(?:pc|laptop|computer|screen)$/.test(cmd)) { execFile('rundll32', ['user32.dll,LockWorkStation']); return 'Locking'; }
  return null;
}

async function runCommand(text) {
  fresh = /\b(new|another) tab\b/i.test(text);
  text = text.replace(/\s*\b(in |on )?(a )?(new|another) tab\b/i, '');
  // "instagram dot com" becomes instagram.com
  let cmd = clean(text.replace(/[\s,]*\bdot\b[\s,]*(?=(com|org|net|co|ke|io|app)\b)/gi, '.')).replace(/^(?:(?:please|can you|could you|will you|zentrix) )+/, '')
    .replace(/ (?:for me|please|now)$/g, '').replace(/\byou tube\b/g, 'youtube');
  const question = /^(what|who|when|where|why|how|which|is|are|do|does|did|tell|explain|write|give)\b/.test(cmd);
  // Common mishearings of "close" and "search"
  cmd = cmd.replace(/^(closed|closes|clothes|clause|claws|cloze|clos)\b/, 'close').replace(/^(saitch|sach|sac|sarch|serch|surch|such|sage)\b/, 'search');
  const done = await device(cmd, text);
  if (done) return typeof done === 'string' ? { say: done } : done;
  if (question) return { chat: true };

  // "open Chrome and search Instagram"
  const both = cmd.match(/^open (?:google )?chrome and (?:search|google)(?: for)? (.+)$/)?.[1];
  if (both) { inChrome('https://www.google.com/search?q=' + encodeURIComponent(both)); return { say: 'Searching ' + both }; }

  const closing = cmd.match(/^(?:close|quit|exit|kill) (?:the |my |your )?(.+?)(?: app)?$/)?.[1];
  if (closing) return { say: await closeApp(closing) };

  const where = cmd.match(/ (?:in|on|using) (chrome|google|youtube)$/)?.[1];
  cmd = cmd.replace(/ in instagram(?= in chrome$)/, '');
  if (where) cmd = cmd.replace(/ (?:in|on|using) \w+$/, '');
  const [, verb, rest] = cmd.match(/^(open|launch|start|run|search|play|google|find) (?:for )?(.+)$/) || [];
  if (!verb) return { say: 'I can’t do that yet' };

  if (where === 'youtube') {
    inChrome('https://www.youtube.com/results?search_query=' + encodeURIComponent(rest));
    return { say: 'Searching YouTube for ' + rest };
  }
  const address = rest.match(/\b[a-z0-9-]+(?:\.[a-z]{2,3})*\.(?:com|org|net|ke|io|app)\b/)?.[0];
  if (address) { inChrome('https://' + address); return { say: 'Opening ' + address }; }
  // Already in a browser? Search right there.
  if (verb === 'search' && !where) {
    const w = await system.active().catch(() => null);
    const browser = { chrome: 'chrome', msedge: 'msedge', firefox: 'firefox' }[w?.proc?.toLowerCase()];
    if (browser) { execFile('cmd', ['/c', 'start', '', browser, 'https://www.google.com/search?q=' + encodeURIComponent(rest)]); return { say: 'Searching ' + rest }; }
  }
  const wantsFile = verb === 'find' || /\b(file|folder|document|photo|picture|video)\b/.test(rest);
  const name = rest.replace(/\b(?:my|the|up|app|application|folder|file|document|called|named)\b/g, '').replace(/\s+/g, ' ').trim();
  if (SITES[name]) {
    if (where === 'chrome') inChrome(SITES[name]); else await openOne(SITES[name]);
    return { say: 'Opening ' + name };
  }
  if (verb === 'search' || verb === 'google') {
    if (!where && verb === 'search') return { chat: true };
    inChrome('https://www.google.com/search?q=' + encodeURIComponent(rest));
    return { say: 'Searching ' + rest };
  }
  if (FOLDERS.includes(name)) { await shell.openPath(app.getPath(name)); return { say: 'Opening ' + name }; }

  const program = !wantsFile && best(name, apps);
  if (program) { execFile('explorer.exe', ['shell:AppsFolder\\' + program.id]); return { say: 'Opening ' + program.name }; }

  const file = await findFile(name);
  if (!file) return { say: `I couldn’t find “${name}”` };
  if (UNSAFE.test(file.full)) { shell.showItemInFolder(file.full); return { say: 'Showing ' + file.name }; }
  await shell.openPath(file.full);
  return { say: 'Opening ' + file.name };
}

// A failed action shows a message instead of crashing
module.exports = async (text) => {
  try { return await runCommand(text); } catch (e) { console.log(e.message); return { say: 'Windows wouldn’t let me do that' }; }
};
module.exports.loadApps = loadApps;
module.exports.findFile = findFile;
module.exports.openOne = openOne;
