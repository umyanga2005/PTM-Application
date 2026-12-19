const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dragonDesktop', {
  isElectron: true,
  platform: process.platform,
  port: Number(process.env.DRAGON_DESKTOP_PORT || 9999),
  appVersion: ipcRenderer.sendSync('desktop-get-app-version'),
  appCommitSha: ipcRenderer.sendSync('desktop-get-app-commit'),
  openGoogleAuth: () => ipcRenderer.invoke('desktop-google-auth'),
  getUpdateSettings: () => ipcRenderer.invoke('desktop-updater-get-settings'),
  saveUpdateSettings: (payload) => ipcRenderer.invoke('desktop-updater-save-settings', payload),
  clearUpdateToken: () => ipcRenderer.invoke('desktop-updater-clear-token'),
  testGithubConnection: (payload) => ipcRenderer.invoke('desktop-updater-test-connection', payload),
  checkForUpdates: () => ipcRenderer.invoke('desktop-updater-check'),
  downloadAndInstallUpdate: (payload) => ipcRenderer.invoke('desktop-updater-download-install', payload),
  onUpdateProgress: (cb) => {
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on('desktop-updater-progress', listener);
    return () => ipcRenderer.removeListener('desktop-updater-progress', listener);
  },
});
