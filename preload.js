'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getState: () => ipcRenderer.invoke('get-state'),

  start: () => ipcRenderer.invoke('start'),
  stop: () => ipcRenderer.invoke('stop'),
  restart: () => ipcRenderer.invoke('restart'),

  openFolder: () => ipcRenderer.invoke('open-folder'),
  openPreview: () => ipcRenderer.invoke('open-preview'),
  copyLink: () => ipcRenderer.invoke('copy-link'),
  chooseFolder: () => ipcRenderer.invoke('choose-folder'),

  setPort: (port) => ipcRenderer.invoke('set-port', port),
  setAutoLaunch: (enabled) => ipcRenderer.invoke('set-auto-launch', enabled),
  setToken: () => ipcRenderer.invoke('set-token'),
  setLang: (lang) => ipcRenderer.invoke('set-lang', lang),

  getQr: (text) => ipcRenderer.invoke('get-qr', text),
  listFiles: () => ipcRenderer.invoke('list-files'),
  deleteFile: (name) => ipcRenderer.invoke('delete-file', name),
  revealFile: (name) => ipcRenderer.invoke('reveal-file', name),

  checkFirewall: () => ipcRenderer.invoke('firewall-check'),
  allowFirewall: () => ipcRenderer.invoke('firewall-allow'),

  onState: (cb) => {
    const handler = (_e, s) => cb(s);
    ipcRenderer.on('state', handler);
    return () => ipcRenderer.removeListener('state', handler);
  },
});
