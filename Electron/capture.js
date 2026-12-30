// Screenshots and screen recording, done by ZENTRIX itself
const { app, BrowserWindow, desktopCapturer, screen } = require('electron');
const fs = require('fs'), path = require('path');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const target = (base, sub, ext) => {
  const dir = path.join(app.getPath(base), sub);
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `ZENTRIX ${new Date().toLocaleString('sv').replace(/:/g, '-')}.${ext}`);
};
async function source(size) {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const thumbnailSize = size ? { width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) } : { width: 0, height: 0 };
  const all = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize });
  return all.find((s) => s.display_id === String(display.id)) || all[0];
}

async function screenshot() {
  // Keep ZENTRIX's own floating windows out of the picture
  const mine = BrowserWindow.getAllWindows().filter((w) => w.isVisible() && w.isAlwaysOnTop());
  mine.forEach((w) => w.setOpacity(0));
  try {
    await wait(300);
    const shot = await source(true);
    if (!shot || shot.thumbnail.isEmpty()) throw new Error('No picture of the screen');
    const file = target('pictures', 'Screenshots', 'png');
    fs.writeFileSync(file, shot.thumbnail.toPNG());
    return file;
  } finally { mine.forEach((w) => w.setOpacity(1)); }
}

let recorder = null, recording = '';
async function start() {
  if (recorder) return false;
  const shot = await source(false);
  const file = target('videos', 'Screen Recordings', 'webm');
  const page = path.join(app.getPath('userData'), 'recorder.html');
  fs.writeFileSync(page, '<meta charset="utf-8">');
  // A hidden window that only ever loads that empty local page
  recorder = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, backgroundThrottling: false } });
  try {
    await recorder.loadFile(page);
    await recorder.webContents.executeJavaScript(`(async () => {
      const fs = require('fs');
      const video = { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: ${JSON.stringify(shot.id)}, maxWidth: 1920, maxHeight: 1080, maxFrameRate: 30 } };
      const get = (o) => navigator.mediaDevices.getUserMedia(o);
      const stream = await get({ video, audio: { mandatory: { chromeMediaSource: 'desktop' } } }).catch(() => get({ video, audio: false }));
      const r = new MediaRecorder(stream, { mimeType: 'video/webm' });
      let saving = Promise.resolve();
      r.ondataavailable = (e) => { saving = saving.then(async () => fs.appendFileSync(${JSON.stringify(file)}, Buffer.from(await e.data.arrayBuffer()))); };
      window.finish = () => new Promise((done) => { r.onstop = () => saving.then(done); r.stop(); stream.getTracks().forEach((t) => t.stop()); });
      r.start(1000);
    })()`, true);
  } catch (e) { recorder.destroy(); recorder = null; throw e; }
  recording = file;
  return true;
}
async function stop() {
  if (!recorder) return '';
  try { await recorder.webContents.executeJavaScript('window.finish().then(() => true)'); }
  finally { recorder.destroy(); recorder = null; }
  return recording;
}
module.exports = { screenshot, start, stop };
