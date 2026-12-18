const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("autoStudioDesktop", {
  isDesktop: true,
  platform: process.platform,
  recordingStatus: () => ipcRenderer.invoke("desktop:recording-status"),
  startRecording: (idleOnly) => ipcRenderer.invoke("desktop:recording-start", idleOnly),
  pauseRecording: (paused) => ipcRenderer.invoke("desktop:recording-pause", paused),
  stopRecording: () => ipcRenderer.invoke("desktop:recording-stop"),
  discardRecording: () => ipcRenderer.invoke("desktop:recording-discard"),
  onRecordingStatus: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("desktop:recording-status", handler);
    return () => ipcRenderer.removeListener("desktop:recording-status", handler);
  },
  openMediaFile: () => ipcRenderer.invoke("desktop:open-media"),
  getMediaFilePath: (file) => webUtils.getPathForFile(file),
  openMediaFolder: () => ipcRenderer.invoke("desktop:open-media-folder"),
  openSubtitleFile: () => ipcRenderer.invoke("desktop:open-subtitle"),
  chooseExportDestination: (defaultName) =>
    ipcRenderer.invoke("desktop:choose-export-destination", defaultName),
  renderMp4: (options) => ipcRenderer.invoke("desktop:render-mp4", options),
  changeBatchExportQueue: (input) => ipcRenderer.invoke("desktop:export-queue", input),
  renderProjectMp4: (target, options) => ipcRenderer.invoke("desktop:render-project-mp4", target, options),
  inspectProjectMp4: (target, options) => ipcRenderer.invoke("desktop:inspect-project-mp4", target, options),
  cancelRender: () => ipcRenderer.invoke("desktop:cancel-render"),
  revealInFolder: (filePath) =>
    ipcRenderer.invoke("desktop:reveal-in-folder", filePath),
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
