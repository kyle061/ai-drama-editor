const {
  app,
  BrowserWindow,
  dialog,
  safeStorage,
  session,
  shell,
} = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
// Isolate package verification from an already running editor and its projects.
// Normal launches preserve Electron's existing userData location.
if (process.env.AUTO_STUDIO_USER_DATA_DIR) {
  app.setPath("userData", path.resolve(process.env.AUTO_STUDIO_USER_DATA_DIR));
}
let service;
let window;
const primaryInstance = app.requestSingleInstanceLock();
app.on("second-instance", () => {
  if (window) {
    if (window.isMinimized()) window.restore();
    window.focus();
  }
});
async function openWindow() {
  if (!service) {
    if (app.isPackaged) {
      process.env.AUTO_STUDIO_BACKEND_BINARY = path.join(
        process.resourcesPath,
        "backend",
        "auto-studio-backend" + (process.platform === "win32" ? ".exe" : ""),
      );
      process.env.AUTO_STUDIO_AI_BINARY = path.join(
        process.resourcesPath,
        "ai-service",
        "auto-studio-ai",
        "auto-studio-ai" + (process.platform === "win32" ? ".exe" : ""),
      );
    }
    const { startServer } = await import(
      pathToFileURL(path.join(__dirname, "../dist/server/server/main.js")).href
    );
    // macOS may ask for Keychain access after an ad-hoc build changes identity.
    // Do not touch the keychain merely to open an editor with no saved keys.
    // Key operations still require OS encryption; never fall back to plaintext.
    const requireEncryption = () => {
      if (!safeStorage.isEncryptionAvailable())
        throw new Error("系统安全存储不可用，请解锁系统钥匙串后重试");
    };
    const cipher = {
      encrypt: (value) => {
        requireEncryption();
        return safeStorage.encryptString(value).toString("base64");
      },
      decrypt: (value) => {
        requireEncryption();
        return safeStorage.decryptString(Buffer.from(value, "base64"));
      },
    };
    service = await startServer({
      port: 0,
      directory: path.join(app.getPath("userData"), "workspace"),
      uiDir: path.join(__dirname, "../dist/ui"),
      cipher,
    });
  }
  window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 900,
    minHeight: 680,
    title: "AI Auto Studio · 视频剪辑工作台",
    backgroundColor: "#141416",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (
      /^https?:\/\//.test(url) &&
      !new URL(url).username &&
      !new URL(url).password
    )
      void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== service.url) {
      event.preventDefault();
      if (
        /^https?:\/\//.test(url) &&
        !new URL(url).username &&
        !new URL(url).password
      )
        void shell.openExternal(url);
    }
  });
  window.webContents.session.setPermissionRequestHandler(
    (contents, permission, callback) =>
      callback(
        permission === "fullscreen" &&
          contents === window?.webContents &&
          new URL(contents.getURL()).origin === service.url,
      ),
  );
  window.webContents.session.setPermissionCheckHandler(
    (contents, permission, origin) =>
      permission === "fullscreen" &&
      contents === window?.webContents &&
      origin.replace(/\/$/, "") === service.url,
  );
  window.webContents.session.on("will-download", (_event, item) => {
    item.setSaveDialogOptions({ title: "保存AI Auto Studio导出文件" });
  });
  window.on("closed", () => {
    window = undefined;
  });
  await window.loadURL(service.url);
}
function handleStartupError(error) {
  dialog.showErrorBox("AI Auto Studio启动失败", error.message);
  app.quit();
}

if (primaryInstance) {
  app
    .whenReady()
    .then(async () => {
      // Leave workspace files and persistent browser storage intact.
      const editorSession = session.defaultSession;
      const results = await Promise.allSettled([
        editorSession.clearCache(),
        editorSession.clearCodeCaches({ urls: [] }),
      ]);
      for (const result of results) {
        if (result.status === "rejected")
          console.warn(
            "AI Auto Studio could not clear its startup cache",
            result.reason,
          );
      }
      await openWindow();
      app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0)
          void openWindow().catch(handleStartupError);
      });
    })
    .catch(handleStartupError);
} else {
  app.quit();
}
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
app.on("before-quit", () => {
  if (service) {
    service.engine.shutdown();
    service.server.close();
  }
});
