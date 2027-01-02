// A small draggable square by default; click it (or Ctrl+Shift+A) for the tall panel on the left
const { app, clipboard, BrowserWindow, ipcMain, screen, globalShortcut, dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const think = require('./brain');

module.exports = function startPanel(speech) {
  let win, box, busy = false, picking = false, origin, mode = 'mini', mini = null;
  const send = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };
  const store = () => path.join(app.getPath('userData'), 'panel-box.json');
  const make = (opts, page) => {
    const w = new BrowserWindow({ frame: false, transparent: true, resizable: false, alwaysOnTop: true, skipTaskbar: true, show: false,
      ...opts, webPreferences: { preload: path.join(__dirname, 'panel-preload.js') } });
    return { w, ready: w.loadFile(path.join(__dirname, page)) };
  };
  const a = screen.getPrimaryDisplay().workArea;
  let spot = { x: a.x, y: a.y + Math.round(a.height / 2) };
  try { const saved = JSON.parse(fs.readFileSync(store(), 'utf8')); spot = saved.tab || spot; mini = saved.mini; } catch {}
  const keep = () => fs.writeFileSync(store(), JSON.stringify({ tab: spot, mini }));
  // The arrow tab always sticks to the nearest screen edge
  const edge = (p) => { const s = screen.getDisplayNearestPoint(p).workArea, r = s.x + s.width - 40, b = s.y + s.height - 40;
    const x = Math.round(Math.max(s.x, Math.min(p.x, r))), y = Math.round(Math.max(s.y, Math.min(p.y, b)));
    const near = Math.min(x - s.x, r - x, y - s.y, b - y);
    return near === x - s.x ? { x: s.x, y } : near === r - x ? { x: r, y } : near === y - s.y ? { x, y: s.y } : { x, y: b }; };
  spot = edge(spot);
  mini ||= { x: a.x + a.width - 360, y: a.y + a.height - 380 };
  const sized = () => ({ x: mini.x, y: mini.y, width: mini.w || 340, height: mini.h || 360 });
  const small = make({ ...spot, width: 40, height: 40, focusable: false }, 'box.html');
  box = small.w;
  const big = make(sized(), 'panel.html');
  win = big.w;

  // Opens the panel on a chat, used by the screen lens
  module.exports.show = async (messages) => {
    await open();
    await win.webContents.executeJavaScript(`window.zxShow(${JSON.stringify({ messages })})`);
  };

  async function open(next = mode) {
    await big.ready; mode = next; box.hide();
    win.setBounds(mode === 'mini' ? sized() : { x: a.x, y: a.y, width: 420, height: a.height });
    send('panel:mode', mode); win.show(); win.focus(); send('panel:slide', true);
  }
  function minimize() { send('panel:slide', false); setTimeout(() => { win.hide(); box.showInactive(); }, 220); }
  win.on('moved', () => { if (mode === 'mini') { const [x, y] = win.getPosition(); mini = { ...mini, x, y }; keep(); } });
  small.ready.then(() => box.showInactive()); // start as the arrow tab
  if (!globalShortcut.register('Control+Shift+A', () => (win.isVisible() ? minimize() : open()))) console.log('Ctrl+Shift+A is taken by another program');

  const mine = (e) => e.sender === win.webContents || e.sender === box.webContents;
  const on = (channel, fn) => ipcMain.on(channel, (e, ...args) => { if (mine(e)) fn(...args); });
  on('panel:minimize', minimize);
  on('panel:close', () => { send('panel:slide', false); setTimeout(() => { win.hide(); box.hide(); }, 220); });
  on('panel:expand', () => open('full'));
  on('panel:shrink', () => open('mini'));
  on('panel:stop', () => think.cancel());
  on('panel:grab', () => { origin = box.getPosition(); });
  on('panel:drag', (x, y) => { const p = edge({ x: origin[0] + x, y: origin[1] + y }); box.setBounds({ ...p, width: 40, height: 40 }); });
  on('panel:drop', () => { const [x, y] = box.getPosition(); spot = { x, y }; keep(); });
  // Show the file in File Explorer, then open it
  on('panel:copy', (t) => clipboard.writeText(t));
  // Transparent windows cannot be resized by Windows, so the corner grip does it
  on('panel:size', (dx, dy) => { if (mode !== 'mini') return; const b = win.getBounds();
    mini = { x: b.x, y: b.y, w: Math.max(300, Math.min(900, b.width + dx)), h: Math.max(320, Math.min(900, b.height + dy)) }; win.setBounds(sized()); keep(); });
  // Web links open in Chrome, or the usual browser if Chrome is not there
  const openWeb = (url) => {
    const chrome = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean)
      .map((dir) => path.join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe')).find((exe) => fs.existsSync(exe));
    if (chrome) require('child_process').execFile(chrome, [url]); else shell.openExternal(url);
  };
  on('panel:reveal', (p) => { if (/^https?:\/\//i.test(p)) { try { openWeb(new URL(p).href); } catch {} return; } while (p && !fs.existsSync(p)) p = /[ .,;:)]/.test(p) ? p.replace(/[ .,;:)][^ .,;:)]*$/, '') : ''; if (!p) return; shell.showItemInFolder(p);
    if (!/\.(exe|bat|cmd|ps1|vbs|js|reg|lnk|scr|msi)$/i.test(p)) shell.openPath(p); });

  ipcMain.handle('panel:run', async (e, text, files) => {
    if (!mine(e)) return '';
    if (busy) return 'Still working on the last one.';
    busy = true;
    // Screen actions work on the window in front, so step aside for them
    const aside = /\b(click|type|screen|this page|scroll|press|dictat\w*|ctrl|alt\+|play|spotify|youtube)\b/i.test(text) && !files.length;
    try {
      if (aside) { win.hide(); await new Promise((r) => setTimeout(r, 400)); }
      const full = files.length ? `${text}\nAttached files (use these paths): ${files.join('; ')}` : text;
      const reply = (await think(full, (step) => send('panel:step', step))) || (think.stopped() ? 'Stopped. Type continue to carry on.' : 'Done.');
      return [reply, ...think.made()].join('\n');
    } catch (err) {
      console.log(err);
      return 'Something went wrong. ' + String(err.message).split('\n')[0].slice(0, 150);
    } finally {
      busy = false;
      if (aside) open();
    }
  });

  ipcMain.handle('panel:attach', async (e) => {
    if (!mine(e) || picking) return [];
    picking = true;
    try { return (await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] })).filePaths.slice(0, 5); }
    finally { picking = false; }
  });

  // Voice recording: turn it into text for you to check before sending
  ipcMain.handle('panel:transcribe', async (e, samples) => {
    if (!mine(e) || !samples.length) return '';
    let max = 0.01;
    for (const v of samples) max = Math.max(max, Math.abs(v));
    return speech.transcribe(samples.map((v) => v * 0.9 / max), true);
  });
};
