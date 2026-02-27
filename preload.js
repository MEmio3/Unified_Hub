// preload.js
// Runs in the renderer (web page) context but has Node/Electron API access.
// contextBridge exposes ONLY the functions the UI needs — nothing more.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  minimize: () => ipcRenderer.send('win-minimize'),
  maximize: () => ipcRenderer.send('win-maximize'),
  closeApp: () => ipcRenderer.send('win-close'),
});
