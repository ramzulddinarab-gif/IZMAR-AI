const { app, BrowserWindow, ipcMain, screen, shell, globalShortcut } = require('electron');
const path = require('path');

const runCommand = require('./commands');
const think = require('./brain');
// What Whisper tends to write when someone says "Hey Zentrix"
// Built from what the offline model actually wrote for "Hi Zentrix" and "Hi Zen"
const WAKE = /^\W*(?:(?:hi|hey|high|highs|heist|hay|i|as)(?:[\s,.!-]+(?:and|in|end|than|then|that))?[\s,.!-]+(?:zen|zan|xen|sen|z|s|c)?[\s-]?(?:tricks|trix|trics|and tricks|matrix|centrics|centrix|sentrix|zentrix|zantrix|zentricks|chicks|checks|zechs)|(?:hi|hey|high)(?:[\s-]end)?[\s,.!-]+(?:zen|zan|xen|sen|then|than|zechs)(?: (?:chicks|checks|tricks))?)\b[\s,.!?-]*/i;

module.exports = function startAssistant(getMainWindow) {
  const dir = app.isPackaged ? path.join(process.resourcesPath, 'models') : path.join(__dirname, 'models');
  const speech = require('./speech')(dir);
  think.setWindow(getMainWindow);
  think.setMic((on) => { muted = !on; mode = 'wake'; phrase = null; pre = []; chunks = []; console.log(muted ? 'Microphone muted' : 'Microphone on'); });
  require('./panel')(speech);
  think.setProgress((t) => island.webContents.send('step', t));
  runCommand.loadApps().then((names) => { speech.setVocabulary(names); });

  const { workArea } = screen.getPrimaryDisplay();
  const island = new BrowserWindow({
    width: 460, height: 150, x: workArea.x + Math.round((workArea.width - 460) / 2), y: workArea.y + 8,
    frame: false, transparent: true, resizable: false, alwaysOnTop: true, skipTaskbar: true,
    focusable: false, show: false,
    webPreferences: { preload: path.join(__dirname, 'island-preload.js'), backgroundThrottling: false },
  });
  // Show anything the island reports (such as microphone errors) in cmd
  island.webContents.on('console-message', (e, level, message) => console.log('[mic]', e.message ?? message));
  island.loadFile(path.join(__dirname, 'island.html'));
  console.log('Voice v30 ready. Say "Hi Zen" or "Hi Zentrix", or press Ctrl+Shift+Z');
  let heard = 0, peak = 0;

  let mode = 'wake', chunks = [], spoke = false, quiet = 0, total = 0, voiced = 0;
  const say = (text) => island.webContents.send('text', text);
  // Once awake, keep listening for more instructions until you say "Leave"
  function next() {
    mode = 'listen'; chunks = []; spoke = false; quiet = 0; total = 0; voiced = 0;
  }
  // Speak a reply and wait until it finishes, so the mic never hears ZENTRIX itself
  let turn = 0, finished = null;
  let saying = '', recent = [], length = 0, since = 0, stopping = false, stopped = false;
  function speak(text) {
    saying = text;
    mode = 'busy';
    const id = ++turn;
    island.webContents.send('speak', text, id, think.voice());
    return new Promise((done) => {
      const timer = setTimeout(() => finished?.(), 3000 + text.length * 110);
      finished = () => { clearTimeout(timer); finished = null; done(); };
    });
  }
  ipcMain.on('spoken', (e, id) => { if (id === turn) finished?.(); });
  async function sleep() {
    await speak('You’re welcome. Call me whenever you need anything.');
    island.hide(); mode = 'wake';
  }
  const LEAVE = /\b(leave|dismiss(ed)?|go to sleep|stop listening|good ?bye|bye+|go away|see you|we re done)\b|\b(you can live|you can go|that s all)( now| by)?$|^live$/;
  // Only short dismissals count, so "leave that, now write an essay" is an instruction
  const leaving = (t) => {
    const s = t.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
    if (/\bleave (that|it|them|this)\b/.test(s)) return false;
    return (s.split(' ').length <= 7 && LEAVE.test(s)) || /\byou (can|may) (now )?(leave|go)( now| bye| thank you)?$/.test(s);
  };
  // Things Whisper writes for noise, not speech
  const NOISE = /^\W*(\[.*\]|\(.*\)|thanks?( you)? for watching|the end|and other software|you)?\W*$/i;

  // Carry out one instruction, then wait for the next
  async function handle(text) {
    console.log('Heard:', text);
    // Drop filler that speech recognition puts in front of a command
    text = text.replace(/^\W*(?:(?:and|so|um+|uh+)\b[\s,.]*)+/i, '');
    if (!think.dictating() && leaving(text)) return sleep();
    if (!NOISE.test(text)) {
      mode = 'busy'; stopped = false; say('Thinking...');
      let reply;
      try { reply = await think(text); } catch (e) { console.log(e); reply = 'Sorry, something went wrong.'; }
      console.log('ZENTRIX:', reply);
      if (reply && !stopped) await speak(reply);
      saying = '';
    }
    next();
  }

  // Boost quiet audio, transcribe it and remove Whisper's repeated words
  async function hear(parts, useOnline) {
    const all = new Float32Array(parts.reduce((n, c) => n + c.length, 0));
    let at = 0, max = 0.01;
    for (const c of parts) { all.set(c, at); at += c.length; }
    for (const v of all) max = Math.max(max, Math.abs(v));
    for (let i = 0; i < all.length; i++) all[i] *= 0.9 / max;
    const text = await speech.transcribe(all, useOnline);
    return text.replace(/\b(.{2,40}?)(?:[.,!? ]+\1\b)+/gi, '$1');
  }

  // Second way to catch "Hey Zentrix": transcribe each short sentence and look for it
  let pre = [], phrase = null, silence = 0, checking = false, floor = 0.003;
  function isLoud(samples) {
    const level = Math.sqrt(samples.reduce((t, v) => t + v * v, 0) / samples.length);
    floor = level < floor ? level : floor * 0.995 + level * 0.005;
    return level > Math.min(0.03, Math.max(0.006, floor * 3));
  }
  async function spot(samples, loud) {
    if (!phrase) {
      pre = [...pre.slice(-3), samples];
      if (loud) { phrase = [...pre]; silence = 0; }
      return;
    }
    phrase.push(samples);
    silence = loud ? 0 : silence + samples.length;
    if (silence < 16000 * 0.6 && phrase.length < 60) return;
    const parts = phrase;
    phrase = null; pre = [];
    if (checking || parts.length < 6) return;
    checking = true;
    try {
      const text = await hear(parts);
      if (text) console.log('wake check heard:', text);
      const match = text.match(WAKE);
      if (match && mode === 'wake') {
        let rest = text.slice(match.index + match[0].length).trim();
        if (rest) rest = (await hear(parts, true)).replace(WAKE, '').trim() || rest;
        listen();
        if (rest) { mode = 'busy'; await handle(rest); }
      }
    } catch (e) { console.log(e); mode = 'wake'; }
    checking = false;
  }

  async function finish() {
    mode = 'busy';
    try {
      const text = (await hear(chunks, true)).replace(WAKE, '').replace(/^(?:trix|tricks)\b[\s,.!?-]*/i, '');
      await handle(text);
    } catch (e) { console.log(e); next(); }
  }

  function listen() {
    phrase = null; next();
    island.showInactive(); say('Listening...'); shell.beep();
    console.log('Listening...');
  }
  const ok = globalShortcut.register('Control+Shift+Z', () => { console.log('Shortcut pressed'); if (mode === 'wake') listen(); else if (mode === 'listen') sleep(); else if (finished) { island.webContents.send('speak', '', ++turn); finished(); } });
  if (!ok) console.log('Ctrl+Shift+Z is taken by another program');

  let muted = false;
  globalShortcut.register('Control+Shift+M', () => {
    muted = !muted; mode = 'wake'; phrase = null; pre = []; chunks = [];
    console.log(muted ? 'Microphone muted' : 'Microphone on');
    island.showInactive(); say(muted ? 'Muted. Ctrl+Shift+M to unmute.' : 'Listening for you again.');
    setTimeout(() => { if (mode === 'wake') island.hide(); }, 2000);
  });
  const interrupt = () => {
    stopped = true; recent = []; length = 0; think.cancel();
    if (finished) { island.webContents.send('speak', '', ++turn); finished(); }
    say('Stopped'); shell.beep();
  };
  // While thinking or talking, check the last 1.6 seconds for "stop"
  function watchStop(samples) {
    recent.push(samples); length += samples.length; since += samples.length;
    while (length > 16000 * 1.6) length -= recent.shift().length;
    if (stopping || since < 16000 * 0.6 || !recent.some(isLoud)) return;
    since = 0; stopping = true;
    const word = /\b(stop|wait|enough)\b/i;
    hear(recent.slice()).then((t) => { if (mode === 'busy' && word.test(t) && !word.test(saying)) interrupt(); })
      .catch(() => {}).finally(() => { stopping = false; });
  }
  ipcMain.on('audio', (event, samples) => {
    if (muted || event.sender !== island.webContents) return;
    if (mode === 'busy') watchStop(samples); else { recent = []; length = 0; }
    // Say "Hi Zentrix" while it is talking to cut it off
    if (finished && speech.heardWakeWord(samples)) { island.webContents.send('speak', '', ++turn); interrupt(); return; }
    if (mode === 'wake') {
      for (const v of samples) peak = Math.max(peak, Math.abs(v));
      heard += samples.length;
      if (heard >= 16000 * 3) { console.log('mic level', peak.toFixed(3)); heard = 0; peak = 0; }
      if (speech.heardWakeWord(samples)) { phrase = null; listen(); return; }
      spot(samples, isLoud(samples));
    } else if (mode === 'listen') {
      chunks.push(samples); total += samples.length;
      // While you are quiet, keep only the last half second
      if (isLoud(samples)) { spoke = true; quiet = 0; voiced += samples.length; } else quiet += samples.length;
      if (!spoke && chunks.length > 4) total -= chunks.shift().length;
      if (spoke && (quiet > 16000 * 2 || total > 16000 * 45)) { if (voiced >= 16000 * 0.25) finish(); else next(); }
    }
  });

  // Tray switch: unloading the page releases the microphone
  return (on) => {
    mode = 'wake'; island.hide();
    if (on) island.loadFile(path.join(__dirname, 'island.html'));
    else island.loadURL('about:blank');
  };
};
