const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('lens', {
  onShot: (fn) => ipcRenderer.on('lens:shot', (e, url) => fn(url)),
  onStep: (fn) => ipcRenderer.on('lens:step', (e, text) => fn(text)),
  ready: () => ipcRenderer.send('lens:ready'),
  ask: (area, question, mode, id) => ipcRenderer.invoke('lens:ask', area, question, mode, id),
  onPart: (fn) => ipcRenderer.on('lens:part', (e, id, text) => fn(id, text)),
  carryOn: () => ipcRenderer.invoke('lens:continue'),
  voice: () => ipcRenderer.invoke('lens:voice'),
  transcribe: (samples) => ipcRenderer.invoke('lens:transcribe', samples),
  copy: (text) => ipcRenderer.send('lens:copy', text),
  close: () => ipcRenderer.send('lens:close'),
});
