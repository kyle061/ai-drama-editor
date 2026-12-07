const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("autoStudioDesktop", {
  isDesktop: true,
  platform: process.platform,
  openMediaFile: () => ipcRenderer.invoke("desktop:open-media"),
  openSubtitleFile: () => ipcRenderer.invoke("desktop:open-subtitle"),
  saveExportPath: (defaultName) =>
    ipcRenderer.invoke("desktop:save-export-path", defaultName),
  renderMp4: (options) => ipcRenderer.invoke("desktop:render-mp4", options),
  cancelRender: () => ipcRenderer.invoke("desktop:cancel-render"),
  revealInFolder: (filePath) =>
    ipcRenderer.invoke("desktop:reveal-in-folder", filePath),
  getMusicAggregatorUrl: () =>
    ipcRenderer.invoke("desktop:music-aggregator-url"),
  onRenderProgress: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("desktop:render-progress", handler);
    return () => ipcRenderer.removeListener("desktop:render-progress", handler);
  },
  onMenuAction: (callback) => {
    const handler = (_event, action) => callback(action);
    ipcRenderer.on("desktop:menu-action", handler);
    return () => ipcRenderer.removeListener("desktop:menu-action", handler);
  },
});
