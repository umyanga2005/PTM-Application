const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dragonDesktop', {
  isElectron: true,
  platform: process.platform,
  port: Number(process.env.DRAGON_DESKTOP_PORT || 9999),
  openGoogleAuth: () => ipcRenderer.invoke('desktop-google-auth'),
});
