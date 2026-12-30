const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopAPI', {
  isDesktop: true,
  getDeviceId: () => ipcRenderer.invoke('pos:get-device-id'),
  getDbPath: () => ipcRenderer.invoke('pos:get-db-path'),
  loadState: () => ipcRenderer.invoke('pos:load-state'),
  saveState: (state) => ipcRenderer.invoke('pos:save-state', state),
  listPrinters: () => ipcRenderer.invoke('pos:list-printers'),
  openDrawer: (options) => ipcRenderer.invoke('pos:open-drawer', options),
  printReceipt: (options) => ipcRenderer.invoke('pos:print-receipt', options),
  createBackup: (label) => ipcRenderer.invoke('pos:create-backup', label),
  listBackups: () => ipcRenderer.invoke('pos:list-backups'),
  restoreBackup: (fileName) => ipcRenderer.invoke('pos:restore-backup', fileName),
});
