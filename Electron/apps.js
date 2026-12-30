// Chrome profiles, searching inside a site, finding a site's window, closing only what was named, desktops
const fs = require('fs'), path = require('path');
const SITES = { youtube: 'https://youtube.com', whatsapp: 'https://web.whatsapp.com', instagram: 'https://www.instagram.com', github: 'https://github.com',
  gmail: 'https://mail.google.com', facebook: 'https://www.facebook.com', 'claude ai': 'https://claude.ai', claude: 'https://claude.ai', 'google drive': 'https://drive.google.com',
  drive: 'https://drive.google.com', 'google docs': 'https://docs.google.com', linkedin: 'https://www.linkedin.com', crunchyroll: 'https://www.crunchyroll.com',
  tiktok: 'https://www.tiktok.com', netflix: 'https://www.netflix.com', twitter: 'https://x.com', 'google cloud': 'https://cloud.google.com' };
const SEARCH = { instagram: (t, u) => (u ? `https://www.instagram.com/${u}/` : 'https://www.instagram.com/explore/search/keyword/?q=' + t),
  facebook: (t) => 'https://www.facebook.com/search/top?q=' + t, youtube: (t) => 'https://www.youtube.com/results?search_query=' + t,
  github: (t) => 'https://github.com/search?q=' + t, linkedin: (t) => 'https://www.linkedin.com/search/results/all/?keywords=' + t, tiktok: (t) => 'https://www.tiktok.com/search?q=' + t };

// Voice typing writes "cloud" for Claude. "Google Cloud" is left alone
const ZEN = /\b(?:zen(?:[\s-]+(?:and[\s-]+)?)?(?:tri(?:x|cks|cs)|check(?:s|side)?)|mutes? and tricks|(?:z|s|c)entr(?:ix|ics|icks)|zantrix|send ?tri(?:x|cks))\b/gi;
const heard = (t) => t.replace(/\bzen checkside\b/gi, 'Zentrix side').replace(ZEN, 'Zentrix').replace(/\bsuper ?(base|biz)\b/gi, 'Supabase').replace(/(?<!google )\bcloud ai\b/gi, 'Claude AI').replace(/\b(open|go to|launch) cloud\b(?! (storage|console|drive|print|shell))/gi, '$1 Claude')
  .replace(/^no problem[^,]*,\s*/i, '').replace(/[.!]\s*(thank you|thanks)\b.*$/i, '');

const squash = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const pairs = (s) => Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2));
function alike(a, b) { // 1 = same, 0 = nothing in common
  const x = pairs(a), y = pairs(b); let same = 0; const left = [...y];
  for (const p of x) { const i = left.indexOf(p); if (i >= 0) { same++; left.splice(i, 1); } }
  return x.length + y.length ? (2 * same) / (x.length + y.length) : 0;
}
// "Ramzul Dean" finds "Ramzulddin"
function matchProfile(list, said) {
  const t = said.toLowerCase().replace(/\b(the|my|chrome|google|profile|account|one)\b/g, ' ').trim();
  const nth = { first: 0, '1st': 0, second: 1, '2nd': 1, third: 2, '3rd': 2, fourth: 3, '4th': 3 }[t];
  if (nth !== undefined) return list[nth];
  const want = squash(t);
  if (!want) return null;
  const score = (p) => Math.max(...[p.name, p.gaia, p.email.split('@')[0], p.email].filter(Boolean).map((n) => { const s = squash(n); return s === want ? 1 : s.includes(want) ? 0.9 : alike(s, want); }));
  const best = list.map((p) => [score(p), p]).sort((a, b) => b[0] - a[0]);
  return best[0] && best[0][0] >= 0.55 && best[0][0] - (best[1]?.[0] || 0) > 0.05 ? best[0][1] : null;
}

// "close file explorer, notepad, open copilot" becomes one instruction each
function commands(text) {
  if (!/^\W*(please )?(close|open)\b/i.test(text) || !/,/.test(text) || /\b(essay|document|file called|write|type)\b/i.test(text)) return null;
  let verb = 'close';
  const out = text.split(/\s*(?:,|\band\b(?= (?:close|open|add)\b))\s*/i).map((x) => x.replace(/[.]+$/, '').replace(/^(and|then) /i, '').trim()).filter(Boolean).map((part) => {
    const m = part.match(/^(please )?(close|open|add|maximi[sz]e|minimi[sz]e)\b/i);
    if (m) { if (/close|open/i.test(m[2])) verb = m[2]; return part; }
    return `${verb} ${part}`;
  });
  return out.length > 1 ? out : null;
}

module.exports = ({ system, calls, mem, save, run, wait, execFile, chromeExe, openChat, desktops, hot }) => {
  function profiles() {
    try {
      const state = JSON.parse(fs.readFileSync(path.join(process.env.LOCALAPPDATA, 'Google/Chrome/User Data/Local State'), 'utf8')).profile;
      const order = state.profiles_order || [];
      return Object.entries(state.info_cache).map(([dir, p]) => ({ dir, name: p.name, gaia: p.gaia_name || '', email: p.user_name || '' }))
        .sort((a, b) => (order.indexOf(a.dir) + 1 || 99) - (order.indexOf(b.dir) + 1 || 99));
    } catch { return []; }
  }
  const label = (p) => p.name + (p.email ? ` (${p.email})` : '');
  const remembered = (site) => profiles().find((p) => p.dir === mem().profiles?.[site]);
  const keyFor = (url) => { const host = new URL(url).hostname.replace(/^(www|web)\./, ''); return Object.keys(SITES).find((k) => new URL(SITES[k]).hostname.replace(/^(www|web)\./, '') === host) || host; };
  async function launch(url, p) {
    const exe = chromeExe();
    if (p && exe) execFile(exe, [`--profile-directory=${p.dir}`, url]); else await run.openOne(url);
  }
  let asking = null;
  const waiting = () => !!asking;
  function remember(site, p) {
    mem().profiles = { ...mem().profiles, [site]: p.dir };
    if (site === 'whatsapp') mem().whatsapp = 'web';
    save();
  }
  // Opens a page in the profile remembered for that site, asking the first time
  async function visit(site, url, named) {
    const list = profiles();
    if (named) {
      const p = matchProfile(list, named);
      if (p) { remember(site, p); await launch(url, p); return `Opened ${site} in your ${label(p)} profile. I will use that one for ${site} from now on.`; }
    } else if (list.length < 2 || !chromeExe()) { await launch(url, list[0]); return `Opening ${site}.`; }
    const p = !named && remembered(site);
    if (p) { await launch(url, p); return `Opened ${site} in your ${p.name} profile.`; }
    asking = { site, url };
    return `${named ? `I could not tell which profile "${named}" is. ` : ''}Which Chrome profile do you use for ${site}? Reply with the number or name.\n${list.map((x, i) => `${i + 1}. ${label(x)}`).join('\n')}`;
  }
  async function answer(q) {
    if (!asking) return null;
    const list = profiles(), a = asking;
    const p = /^(number )?\d$/i.test(q) ? list[q.match(/\d/)[0] - 1] : q.split(' ').length <= 4 ? matchProfile(list, q) : null;
    if (!p) { asking = null; return null; }
    asking = null; remember(a.site, p); await launch(a.url, p);
    return `Opened ${a.site} in your ${label(p)} profile. I will use that one for ${a.site} from now on.`;
  }

  async function closeOnly(name) {
    const want = squash(name);
    const explorer = /^(windows)?(file)?explorer$/.test(want);
    const match = async () => (await system.windows()).filter((w) => {
      if (/electron|zentrix/i.test(w.proc) || w.cls === 'Progman') return false;
      if (explorer) return w.cls === 'CabinetWClass';
      if (w.cls === 'CabinetWClass' || /^(chrome|msedge|brave|cmd|powershell|windowsterminal)$/i.test(w.proc)) return false;
      return [w.proc, w.title, w.title.split(' - ').pop()].some((t) => squash(t) === want || (want.length > 4 && squash(t).includes(want)));
    });
    let open = await match();
    if (!open.length) return null;
    await system.closeWindows(open.map((w) => w.h));
    for (let i = 0; i < 3; i++) {
      await wait(1000);
      open = await match();
      if (!open.length) { await wait(1500); open = await match(); if (!open.length) return `${name} is closed.`; } // make sure it does not come back
      if (explorer) await system.closeExplorer(); else await system.closeWindows(open.map((w) => w.h));
    }
    console.log('Still open:', open);
    return `I could not keep ${name} closed; a window of it is still open.`;
  }

  async function handle(q) {
    q = q.replace(/\bfile ex\w*r\b/i, 'file explorer');
    const play = q.match(/^(.*\b(?:search|google)\b.*?),?\s+(?:and )?then play (?:it|that|them) (?:in|on) spotify$/i);
    if (play) {
      const said = await handle(play[1]);
      const artist = play[1].match(/\bby (.+)$/i)?.[1] || play[1].replace(/^.*\b(?:search|google)(?: for)? /i, '');
      execFile('cmd', ['/c', 'start', '', 'spotify:search:' + encodeURIComponent(artist)]);
      return `${said} I tried to open Spotify at ${artist}, but I have not played anything.`;
    }
    let m;
    const a = await answer(q);
    if (a) return a;
    const list = q.match(/^close (.+)$/i)?.[1];
    if (list && !/\b(all|everything|except|tabs?)\b/i.test(list)) {
      const names = list.split(/\s*(?:,|\band\b)\s*/i).map((n) => n.replace(/^(the|my) /i, '')).filter(Boolean);
      if (names.length > 1) {
        const results = [];
        for (const n of names) results.push((await handle(`close ${n}`)) || (await run(`close ${n}`)).say);
        return results.join(' ');
      }
    }
    if (/^(what|which|list|show)\b.{0,20}\bchrome profiles?\b/i.test(q)) return 'Your Chrome profiles:\n' + profiles().map((p, i) => `${i + 1}. ${label(p)}`).join('\n') + '\nRemembered: ' + (Object.keys(mem().profiles || {}).map((s) => `${s} in ${remembered(s)?.name}`).join(', ') || 'none yet') + '.';
    if ((m = q.match(/^(?:i )?use (?:the |my )?(.+?) (?:chrome )?(?:profile|account) for ([\w ]+)$/i))) {
      const p = matchProfile(profiles(), m[1]);
      if (p) { remember(m[2].toLowerCase(), p); return `I will use your ${label(p)} profile for ${m[2]}.`; }
      return `I could not tell which profile "${m[1]}" is. Say "list chrome profiles".`;
    }
    // Maximize the Chrome window that has a site, and bring that tab up
    if ((m = q.match(/^(max\w*|min\w*|restore|show|switch to|bring up|go to)\s+(?:the |my )?(?:google )?(?:chrome|edge|browser)? ?(?:window|tab)\s+(?:that |which )?(?:has|have|with|contains)\s+(.+?)(?: (?:in|on) it| open(?: in it)?)?$/i)
      || q.match(/^(show|switch to|bring up|go to)\s+(?:the |my )?(.+?) tab$/i))) {
      const act = /^min/i.test(m[1]) ? 'minimize' : /^max/i.test(m[1]) ? 'maximize' : 'focus';
      return (await calls.focusSite(m[2], act)) ? `${m[2]} is on screen.` : `I found no browser tab with ${m[2]}.`;
    }
    if ((m = q.match(/^(open|max\w*|show|switch to|bring up|go to)\s+(?:the )?(?:google )?chrome window (?:in which|where|with|that has|which has) (?:the )?(.+?)(?: tab)?(?: is)?(?: open(?:ed)?)?$/i)))
      return (await calls.focusSite(m[2], /^max/i.test(m[1]) ? 'maximize' : 'focus')) ? `${m[2]} is on screen.` : `I found no Chrome tab with ${m[2]}.`;
    // Search in a browser, then check that the results really opened
    if ((m = q.match(/^(?:open )?(microsoft edge|edge|google chrome|chrome) and (?:search|google)(?: for)? (.+)$/i))) {
      const edge = /edge/i.test(m[1]), term = m[2];
      execFile('cmd', ['/c', 'start', '', edge ? 'msedge' : 'chrome', (edge ? 'https://www.bing.com/search?q=' : 'https://www.google.com/search?q=') + encodeURIComponent(term)]);
      const first = squash(term).slice(0, 12);
      for (let i = 0; i < 10; i++) {
        await wait(800);
        if ((await system.windows()).some((w) => (edge ? /msedge/i : /chrome/i).test(w.proc) && squash(w.title).includes(first))) return `I searched ${term} in ${edge ? 'Edge' : 'Chrome'}. The results page is open.`;
      }
      return `I sent the search to ${edge ? 'Edge' : 'Chrome'}, but I could not confirm that the results opened.`;
    }
    // "open instagram and search for mike amos 141"
    if ((m = q.match(/^(?:open |go to )?(instagram|facebook|youtube|github|linkedin|tiktok|whatsapp) (?:and )?(?:search|look)(?: for)? (.+)$/i) || q.match(/^(?:search|look)(?: for)? (.+) (?:on|in) (instagram|facebook|youtube|github|linkedin|tiktok|whatsapp)$/i))) {
      const first = /^(instagram|facebook|youtube|github|linkedin|tiktok|whatsapp)$/i.test(m[1]);
      const site = (first ? m[1] : m[2]).toLowerCase(), term = (first ? m[2] : m[1]).replace(/^(the |my )/i, '').trim();
      if (site === 'whatsapp') return (await openChat(term)).say;
      // "my kamosan 41" means your own account: take the closest of your sign-in names
      const own = /\bmy /i.test(m[0]) && profiles().map((p) => p.email.split('@')[0]).filter(Boolean)
        .map((u) => [alike(squash(u), squash(term)), u]).sort((x, y) => y[0] - x[0])[0];
      const joined = own && own[0] >= 0.4 ? own[1] : term.replace(/\s+/g, ''), user = /\d|_|\./.test(joined) && /^[\w.]+$/.test(joined) ? joined.toLowerCase() : '';
      const said = await visit(site, SEARCH[site](encodeURIComponent(term), user));
      return asking ? said : `I ${user ? 'opened' : 'searched for'} ${user || term} on ${site}.`;
    }
    if ((m = q.match(/^(?:open|go to|launch) (.+?)(?: (?:by|with|using|in|on|from|as|for) (?:the |my )?(.+?))?$/i))) {
      let site = m[1].toLowerCase().replace(/^(the|my) /, ''), named = m[2];
      if (named && !/\b(profile|account)\b/i.test(named) && !matchProfile(profiles(), named)) return null;
      if (named && /^(chrome|google|browser|google chrome)$/i.test(named)) named = undefined;
      const url = SITES[site] || (/^[a-z0-9-]+(\.[a-z]{2,})+$/.test(site) ? 'https://' + site : '');
      if (!url) return null;
      if (!named && (await system.startApps().catch(() => [])).some((x) => squash(x.Name) === squash(site))) return null; // installed apps open as apps
      return visit(site, url, named);
    }
    if ((m = q.match(/^close (?:the |my )?(.+?)(?: app| window)?$/i)) && !/^(all|everything)\b|\b(tabs?|chrome|edge|zentrix|it|this|that|desktop|call)\b/i.test(m[1])) {
      const done = await closeOnly(m[1]);
      if (done) return done;
      if (!SITES[m[1].toLowerCase()]) return `I don't see ${m[1]} open.`;
      return null;
    }
    if ((m = q.match(/^(?:add|create|make) (?:a )?(?:new )?(?:virtual )?desktop ?(\d)?$/i))) {
      const count = () => desktops().catch(() => 0);
      const before = await count(), target = m[1] ? Number(m[1]) : before + 1;
      if (before && before >= target) return `Desktop ${target} already exists. You have ${before}.`;
      for (let i = 0; i < Math.max(1, Math.min(8, target - Math.max(before, 1))); i++) { await hot(91, 17, 68); await wait(700); }
      const now = await count();
      return now > before ? `You now have ${now} desktops.` : 'I pressed the new desktop shortcut, but I could not confirm that it was added.';
    }
    return null;
  }
  // "Zentrics" or "Cran chyroll" still finds the closest open window
  async function closest(name) {
    const want = squash(name);
    const list = (await system.windows()).filter((w) => w.cls !== 'Progman' && !/^(cmd|powershell)$/i.test(w.proc));
    const scored = list.map((w) => [Math.max(...[w.proc, w.title, w.title.split(' - ').pop()].map((t) => alike(squash(t), want))), w]).sort((a, b) => b[0] - a[0]);
    return scored[0]?.[0] >= 0.6 ? scored[0][1] : null;
  }
  return { handle, waiting, visit, launch, remembered, keyFor, closest };
};
Object.assign(module.exports, { heard, commands, matchProfile });
