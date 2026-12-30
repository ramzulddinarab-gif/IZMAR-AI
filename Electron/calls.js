// Call buttons, specific chats and news. Buttons are pressed from inside the app where Windows allows it
const APPS = 'chrome|msedge|brave|firefox|whatsapp.*|zoom|ms-teams|teams|discord';
const HANG = /^(end call|leave call|hang ?up|leave meeting|leave)( \(.*\))?$/i;
const MIC_OFF = /^(mute|mute (my )?(mic|microphone|audio)|turn off (my )?(mic|microphone)|turn (mic|microphone) off|microphone on)( \(.*\))?$/i;
const MIC_ON = /^(unmute|unmute (my )?(mic|microphone|audio)|turn on (my )?(mic|microphone)|turn (mic|microphone) on|microphone off)( \(.*\))?$/i;
const CAM_OFF = /^(turn off (my )?(camera|video)|turn (camera|video) off|stop (my )?(camera|video))( \(.*\))?$/i;
const CAM_ON = /^(turn on (my )?(camera|video)|turn (camera|video) on|start (my )?(camera|video))( \(.*\))?$/i;
const BIG = /^(enter )?(full ?screen|maximi[sz]e|expand)( call| window)?( \(.*\))?$|^((back|return) to (call|tab)|open in (main )?window|pop ?in)( \(.*\))?$/i;

module.exports = ({ input, system, openSite, wait, clear = (job) => job() }) => {
  const b64 = (t) => Buffer.from(String(t)).toString('base64');
  const HEAD = `
$A = [System.Windows.Automation.AutomationElement]
$T = [System.Windows.Automation.ControlType]
$all = [System.Windows.Automation.Condition]::TrueCondition
$ids = @(Get-Process | ? { $_.ProcessName -match '^(${APPS})$' } | % Id)
`;
  const parse = (j) => [].concat(JSON.parse((j || '[]').replace(/[\u0000-\u001f]/g, ' ')));
  // Every button in every call-capable window, including the small floating call strip
  const buttons = () => input.live(HEAD + `
$out = @()
foreach ($w in $A::RootElement.FindAll('Children', $all)) {
  if ($ids -notcontains $w.Current.ProcessId) { continue }
  $or = New-Object System.Windows.Automation.OrCondition((New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, $T::Button)), (New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, $T::CheckBox)))
  foreach ($e in $w.FindAll('Descendants', $or)) { $c = $e.Current; $r = $c.BoundingRectangle
    if ($c.Name -and $r.Width -gt 4) { $out += @{ n = $c.Name; win = [string]$w.Current.NativeWindowHandle; x = [int]$r.X; y = [int]$r.Y; w = [int]$r.Width; h = [int]$r.Height } } }
}
ConvertTo-Json -Compress @($out)`).then(parse);

  // Everything readable in one window, so it does not matter what is in front
  const readWindow = (handle) => input.live(HEAD + `
$w = $A::FromHandle([IntPtr][long]${Number(handle)})
$out = foreach ($e in $w.FindAll('Descendants', $all)) { $c = $e.Current; $r = $c.BoundingRectangle
  if ($c.Name -and -not $c.IsOffscreen -and $r.Width -gt 4) { @{ n = $c.Name; x = [int]$r.X; y = [int]$r.Y; w = [int]$r.Width; h = [int]$r.Height; edit = ($c.ControlType -eq $T::Edit) } } }
ConvertTo-Json -Compress @($out | Select-Object -First 2500)`).then(parse);

  // Press a button by name in one window without moving the mouse
  const invoke = (b) => input.live(HEAD + `
$w = $A::FromHandle([IntPtr][long]${Number(b.win)})
$name = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64(b.n)}'))
$e = $w.FindFirst('Descendants', (New-Object System.Windows.Automation.PropertyCondition($A::NameProperty, $name)))
$o = $null
if ($e -and $e.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$o)) { $o.Invoke(); 'ok' }
elseif ($e -and $e.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$o)) { $o.Toggle(); 'ok' }`).then((r) => r === 'ok');

  const clean = (b) => b.n.replace(/[\u200b\u200e\u200f]/g, '').trim();
  async function callButtons() {
    let list = await buttons();
    if (!list.some((b) => HANG.test(clean(b)))) { await wait(700); list = await buttons(); } // browsers build this list on the first look
    const calls = new Set(list.filter((b) => HANG.test(clean(b))).map((b) => b.win));
    return { list: list.filter((b) => calls.has(b.win)), seen: list };
  }
  const press = async (b) => { if (!(await invoke(b))) await input.tap(b); };
  const log = (list) => console.log('Call buttons seen:', [...new Set(list.map(clean))].filter((n) => n.length < 45).join(' | '));

  async function control(kind) {
    const { list, seen } = await callButtons();
    if (!list.length) { log(seen); return 'I could not find a call in progress, so I changed nothing.'; }
    const find = (re, from = list) => from.find((b) => re.test(clean(b)));
    if (kind === 'end') {
      const win = find(HANG).win;
      await press(find(HANG));
      await wait(1500);
      return (await callButtons()).list.some((b) => b.win === win) ? 'I pressed end call, but the call still looks active.' : 'The call has ended.';
    }
    if (kind === 'big') {
      const button = find(BIG), win = (button || list[0]).win;
      if (button) await press(button);
      await wait(1200);
      // "Back to tab" closes the strip, so the window to enlarge is the one now holding the call
      const now = (await callButtons()).list[0]?.win || win;
      const done = (await input.windowDo(now, 'maximize')) === 'ok';
      if (!button) log(list);
      return done ? 'I enlarged the call window.' : 'I could not enlarge the call window.';
    }
    const [mic, on] = [kind.startsWith('mic'), kind.endsWith('on')];
    const want = mic ? (on ? MIC_ON : MIC_OFF) : (on ? CAM_ON : CAM_OFF);
    const other = mic ? (on ? MIC_OFF : MIC_ON) : (on ? CAM_OFF : CAM_ON);
    const thing = mic ? 'microphone' : 'camera', state = on ? 'on' : 'off';
    const button = find(want);
    if (!button) {
      if (find(other)) return `Your ${thing} is already ${state}.`;
      log(list);
      return `I found the call but not its ${thing} button, so I changed nothing.`;
    }
    await press(button);
    await wait(900);
    const after = (await callButtons()).list;
    return find(other, after) && !find(want, after) ? `Your ${thing} is ${state}.` : `I pressed the ${thing} button, but I could not confirm that it is ${state}.`;
  }

  async function focusSite(name, action) {
    const handle = await input.live(HEAD + `
$want = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64(name.toLowerCase().replace(/ ai$/, ''))}'))
$cond = New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, $T::TabItem)
$done = $false
foreach ($w in $A::RootElement.FindAll('Children', $all)) {
  if ($done -or $ids -notcontains $w.Current.ProcessId) { continue }
  foreach ($t in $w.FindAll('Descendants', $cond)) {
    if (-not $t.Current.Name.ToLower().Contains($want)) { continue }
    $o = $null; if ($t.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$o)) { $o.Select() }
    [string]$w.Current.NativeWindowHandle; $done = $true; break
  }
}`);
    return /^\d+$/.test(handle) && (await input.windowDo(handle, action)) === 'ok';
  }
  // "Pookiebear" matches "Pookiebear 🌹❤️"
  const squash = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  async function appWindow(re, url, site) {
    const find = async () => (await system.windows()).find((w) => re.test(w.title) && !/electron|zentrix/i.test(w.proc) && /^(chrome|msedge|brave|firefox|whatsapp)/i.test(w.proc));
    let w = await find();
    if (!w) await openSite(url, site);
    for (let i = 0; !w && i < 20; i++) { await wait(500); w = await find(); }
    if (w) await input.windowDo(w.h, 'maximize');
    return w;
  }
  const openChat = (app, name) => clear(() => chat(app, name));
  async function chat(app, name) {
    const insta = app === 'instagram', label = insta ? 'Instagram' : 'WhatsApp';
    const no = (say) => ({ ok: false, say });
    const want = squash(name);
    if (!want) return no('Tell me the contact name.');
    const w = await appWindow(new RegExp(label, 'i'), insta ? 'https://www.instagram.com/direct/inbox/' : 'https://web.whatsapp.com', app);
    if (!w) return no(`I could not open ${label}.`);
    let items = [];
    const look = async () => (items = await readWindow(w.h));
    const until = async (test, tries = 12) => { for (let i = 0; i < tries; i++) { await look(); const hit = test(); if (hit) return hit; await wait(500); } return null; };
    if (insta) {
      // Go to the inbox if another Instagram page is showing
      const inbox = await until(() => items.find((x) => /^(direct|messages?|messenger)\b/i.test(x.n.trim())), 6);
      if (inbox) { await press({ ...inbox, win: w.h }); await wait(1500); }
    }
    const row = () => items.filter((x) => !x.edit && squash(x.n).includes(want)).sort((a, b) => a.x - b.x || a.y - b.y)[0];
    let found = await until(row, 8);
    if (!found) {
      const box = items.find((x) => /search or start|search input|^search/i.test(x.n));
      if (box) await input.tap(box); else if (!insta) await input.keys('^%/'); // WhatsApp Web's search shortcut
      if (box || !insta) { await input.keys('^a'); await input.type(name); found = await until(row, 10); }
    }
    const header = (at) => items.some((x) => squash(x.n).includes(want) && x.x > at.x + at.w * 0.8) || items.some((x) => x.edit && squash(x.n).includes(want) && !/search/i.test(x.n));
    if (found) {
      await press({ ...found, win: w.h });
      if (await until(() => header(found), 4)) return { ok: true, say: `${name}'s chat is open on ${label}.` };
      // Some rows only answer a real click
      await input.tap(found);
      if (await until(() => header(found), 6)) return { ok: true, say: `${name}'s chat is open on ${label}.` };
      return no(`I clicked ${name}, but I could not confirm that the chat opened.`);
    }
    if (insta && /^[\w.]+$/.test(name)) { // treat it as a username
      await openSite(`https://www.instagram.com/${name}/`, app);
      const message = await until(() => items.find((x) => /^message$/i.test(x.n.trim())));
      if (message) { await press({ ...message, win: w.h }); await wait(2500); return { ok: true, say: `I opened the message window for ${name}.` }; }
    }
    console.log(`${label} text seen:`, items.map((x) => x.n.slice(0, 30)).slice(0, 80).join(' | '));
    return no(`I could not find a ${label} chat called ${name}.`);
  }

  // Recent headlines from Google News, free and without a key
  async function headlines(query) {
    const res = await fetch('https://news.google.com/rss/search?hl=en-KE&gl=KE&ceid=KE:en&q=' + encodeURIComponent(query + ' when:14d'), { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error('News ' + res.status);
    const get = (item, tag) => (item.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))?.[1] || '').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"');
    const list = (await res.text()).split('<item>').slice(1).map((i) => ({ title: get(i, 'title'), at: new Date(get(i, 'pubDate')) }))
      .filter((i) => i.title && !Number.isNaN(i.at.getTime())).sort((a, b) => b.at - a.at).slice(0, 12);
    return list.map((i) => `${i.at.toDateString()}: ${i.title}`).join('\n');
  }

  // Returns a reply for a call or chat request, or null for anything else
  async function handle(q) {
    const t = q.replace(/^(?:(?:can|could) you |please )+/i, '').replace(/[?.!]+$/, '').replace(/\s+/g, ' ').trim();
    const inCall = /\b(call|meeting|meet)\b/i.test(t);
    let m;
    if (/^(end|cut|drop|leave|hang ?up)( the| this| my)?( voice| video)? ?(call|meeting)?( on \w+| in \w+)?$/i.test(t) && (inCall || /hang/i.test(t))) return control('end');
    if (/^(max|maximi[sz]e|enlarge|expand|full ?screen)\b.*\bcall\b|^make (the )?call (window )?(full|bigger|big)/i.test(t)) return control('big');
    if ((m = t.match(/^(?:turn|switch) (on|off) (?:the |my )?(mic|microphone|video|camera)\b(.*)$/i) || t.match(/^(?:turn|switch) (?:the |my )?(mic|microphone|video|camera) (on|off)\b(.*)$/i))) {
      const state = /^(on|off)$/i.test(m[1]) ? m[1] : m[2], what = /^(on|off)$/i.test(m[1]) ? m[2] : m[1];
      return control(`${/mic/i.test(what) ? 'mic' : 'cam'}-${state.toLowerCase()}`);
    }
    if ((m = t.match(/^(stop|start|enable|disable) (?:the |my )?(video|camera|mic|microphone)\b/i))) return control(`${/mic/i.test(m[2]) ? 'mic' : 'cam'}-${/start|enable/i.test(m[1]) ? 'on' : 'off'}`);
    if ((m = t.match(/^(un)?mute\b(.*)$/i))) {
      // A bare "mute" outside a call still means the laptop's sound
      if (/volume|sound|laptop|speaker|music/i.test(m[2])) return null;
      if (!inCall && !/mic|my(self)?\b/i.test(m[2]) && !(await callButtons()).list.length) return null;
      return control(m[1] ? 'mic-on' : 'mic-off');
    }
    const app = /instagram|\binsta\b|\big\b/i.test(t) ? 'instagram' : 'whatsapp';
    const rest = t.replace(/ (?:on|in) (?:whatsapp|instagram|insta|ig)$/i, '').replace(/^(open|show)( me)?( the| my)? (whatsapp|instagram) /i, '$1 ');
    m = rest.match(/^(?:open|show)(?: me)?(?: the| my)? (?:chat|dm)s? (?:with|of|for) (.+)$/i) || rest.match(/^(?:open|show)(?: me)? (.+?)(?:'s|’s)? (?:chat|dm)$/i);
    if (m && !/^(a|the|my|new|this|that|history|whatsapp|instagram)$/i.test(m[1])) return (await openChat(app, m[1])).say;
    return null;
  }
  return { handle, openChat, headlines, focusSite };
};
