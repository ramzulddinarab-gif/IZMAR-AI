const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('island', {
  audio: (samples) => ipcRenderer.send('audio', samples),
  spoken: (id) => ipcRenderer.send('spoken', id),
  onStep: (fn) => ipcRenderer.on('step', (e, t) => fn(t)),
  onText: (fn) => ipcRenderer.on('text', (e, t) => fn(t)),
  onSpeak: (fn) => ipcRenderer.on('speak', (e, t, id, g) => fn(t, id, g)),
});
