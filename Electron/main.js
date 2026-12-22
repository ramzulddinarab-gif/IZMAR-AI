const { app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, shell } = require('electron');
const http = require('http');
const path = require('path');

const SITE = 'https://izmar-ai.vercel.app';
const PORT = 54321;
const LOCAL = `http://127.0.0.1:${PORT}`;

let win, tray, authServer, quitting = false;
const show = () => { win.show(); win.focus(); };

// Shown in the normal browser after Google; hands the tokens back to the app
const CALLBACK_PAGE = `<!doctype html><meta charset="utf-8"><title>ZENTRIX AI</title>
<p id="m">Signing you in...</p>
<script>
  const data = location.hash.slice(1) || location.search.slice(1);
  history.replaceState(null, '', '/callback');
  fetch('/token', { method: 'POST', body: data })
    .then(() => { document.getElementById('m').textContent = 'Done. You can close this tab and return to ZENTRIX.'; });
</script>`;

function googleSignIn(url) {
  if (authServer) authServer.close();
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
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

app.whenReady().then(() => {
  win = new BrowserWindow({
    width: 1000,
    height: 700,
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
});

app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => globalShortcut.unregisterAll());
