const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopAPI', {
  isDesktop: true,
  getDeviceId: () => ipcRenderer.invoke('pos:get-device-id'),
  loadState: () => ipcRenderer.invoke('pos:load-state'),
  saveState: (state) => ipcRenderer.invoke('pos:save-state', state),
  printReceipt: (options) => ipcRenderer.invoke('pos:print-receipt', options),
});
