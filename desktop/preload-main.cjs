// Main window: one small, fixed bridge to the Mac app (folder picker for 실제 작업 모드).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lccDesktop', {
  pickFolder: () => ipcRenderer.invoke('work:pick-folder'),
});
