const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  googleSignIn: (url) => ipcRenderer.invoke('google-sign-in', url),
});
