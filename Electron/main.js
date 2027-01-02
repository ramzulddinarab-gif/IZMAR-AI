const { app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, shell } = require('electron');
const http = require('http');
const path = require('path');
const fs = require('fs');
const startAssistant = require('./assistant');

const SITE = 'https://izmar-ai.vercel.app';
const PORT = 54321;
const LOCAL = `http://127.0.0.1:${PORT}`;

let win, tray, authServer, quitting = false;
const show = () => { win.show(); win.focus(); };

// Shown in the normal browser after Google; hands the tokens back to the app
const CALLBACK_PAGE = `<!doctype html><meta charset="utf-8"><title>ZENTRIX AI</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;text-align:center;
    background:radial-gradient(circle at 50% 30%,#0b2a4a,#030a14 65%);color:#e5f3ff;font-family:Segoe UI,sans-serif}
  .card{padding:44px 56px;border:1px solid #1d5a80;border-radius:24px;background:#0a1626cc;
    box-shadow:0 0 60px #0a84ff33;animation:in .5s ease-out}
  img{width:96px;height:96px;border-radius:50%;border:2px solid #29b6ff;animation:glow 2s infinite alternate}
  h1{letter-spacing:5px;margin:22px 0 6px}h1 span{color:#29b6ff}
  p{color:#8fc9ee;margin:0}
  @keyframes in{from{opacity:0;transform:translateY(16px)}}
  @keyframes glow{from{box-shadow:0 0 8px #29b6ff55}to{box-shadow:0 0 32px #29b6ffcc}}
</style>
<div class="card"><img src="/icon" alt=""><h1>ZENTRIX <span>AI</span></h1><p id="m">Signing you in...</p></div>
<script>
  const data = location.hash.slice(1) || location.search.slice(1);
  history.replaceState(null, '', '/callback');
  const say = (t) => { document.getElementById('m').textContent = t; };
  fetch('/token', { method: 'POST', body: data })
    .then(() => say(data.includes('access_token')
      ? 'You are signed in. Close this tab and return to ZENTRIX.'
      : 'Sign-in failed. Return to ZENTRIX and try again.'))
    .catch(() => say('Could not reach ZENTRIX. Please try again.'));
</script>`;

function googleSignIn(url) {
  if (authServer) authServer.close();
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/icon') {
        res.writeHead(200, { 'Content-Type': 'image/x-icon' });
        return res.end(fs.readFileSync(path.join(__dirname, 'icon.ico')));
      }
      if (req.method === 'GET' && req.url.startsWith('/callback')) {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        return res.end(CALLBACK_PAGE);
      }
      if (req.method === 'POST' && req.url === '/token' && req.headers.origin === LOCAL) {
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', () => {
          res.end('ok');
          clearTimeout(timer);
          server.close();
          const p = new URLSearchParams(body);
          if (p.get('access_token')) {
            resolve({ access_token: p.get('access_token'), refresh_token: p.get('refresh_token') });
          } else {
            reject(new Error(p.get('error_description') || 'Google sign-in failed.'));
          }
          show();
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });
    authServer = server;
    const timer = setTimeout(() => { server.close(); reject(new Error('Sign-in timed out.')); }, 180000);
    server.on('error', (err) => { clearTimeout(timer); reject(err); });
    server.on('close', () => clearTimeout(timer));
    server.listen(PORT, '127.0.0.1', () => shell.openExternal(url));
  });
}

ipcMain.handle('google-sign-in', (event, url) => {
  const from = new URL(event.senderFrame.url).origin;
  const to = new URL(url);
  if (from !== SITE || to.protocol !== 'https:' || !to.hostname.endsWith('.supabase.co')) {
    throw new Error('Blocked request.');
  }
  return googleSignIn(to.href);
});

// One copy only: opening it again just shows the window
if (!app.requestSingleInstanceLock()) { console.log('ZENTRIX is already running. Quit it from the tray first.'); app.exit(0); }
app.on('second-instance', () => win && show());

app.whenReady().then(() => {
  if (app.isPackaged) require('electron-updater').autoUpdater.checkForUpdatesAndNotify().catch((e) => console.log(e.message));
  // Start with Windows, hidden in the tray
  const login = { path: process.execPath, args: app.isPackaged ? ['--hidden'] : [__dirname, '--hidden'] };
  const off = path.join(app.getPath('userData'), 'no-autostart');
  const autostart = (on) => {
    if (on) fs.rmSync(off, { force: true }); else fs.writeFileSync(off, '');
    app.setLoginItemSettings({ openAtLogin: on, ...login });
  };
  autostart(!fs.existsSync(off));
  win = new BrowserWindow({
    width: 1000,
    height: 700,
    show: !process.argv.includes('--hidden'),
    autoHideMenuBar: true,
    backgroundColor: '#040B16',
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  win.loadURL(SITE);
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });

  tray = new Tray(path.join(__dirname, 'icon.ico'));
  tray.setToolTip('ZENTRIX AI');
  tray.on('click', show);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open', click: show },
    { label: 'Reload', click: () => win.loadURL(SITE) },
    { label: 'Quit', click: () => app.quit() },
  ]));

  globalShortcut.register('Control+Shift+Space', show);
  const setListening = startAssistant(() => win);
  require('./lens')();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open', click: show },
    { label: 'Reload', click: () => win.loadURL(SITE) },
    { label: 'Start with Windows', type: 'checkbox', checked: !fs.existsSync(off), click: (item) => autostart(item.checked) },
    { label: 'Listen for "Hey Zentrix"', type: 'checkbox', checked: true, click: (item) => setListening(item.checked) },
    { label: 'Quit', click: () => app.quit() },
  ]));
});

app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => globalShortcut.unregisterAll());
