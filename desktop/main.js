const { app, BrowserWindow, dialog } = require("electron");
const { spawn, exec } = require("child_process");
const http = require("http");
const path = require("path");
const { autoUpdater } = require("electron-updater");

const BACKEND_PORT = 8000;
const BACKEND_URL = `http://127.0.0.1:${BACKEND_PORT}`;
let backendProc = null;
let mainWindow = null;

function startBackend() {
  const envFile = path.join(app.getPath("userData"), ".env");
  const env = {
    ...process.env,
    PORT: String(BACKEND_PORT),
    HOST: "127.0.0.1",
    ZUZUKI_ENV_FILE: envFile,
  };

  if (app.isPackaged) {
    const exePath = path.join(process.resourcesPath, "zuzuki-backend.exe");
    backendProc = spawn(exePath, [], { env, windowsHide: true });
  } else {
    const pyPath = path.join(__dirname, "..", "backend", ".venv", "Scripts", "python.exe");
    const scriptPath = path.join(__dirname, "..", "backend", "run_server.py");
    backendProc = spawn(pyPath, [scriptPath], {
      cwd: path.join(__dirname, "..", "backend"),
      env,
      windowsHide: true,
    });
  }

  backendProc.on("error", (err) => {
    dialog.showErrorBox("Zuzuki Backend Error", String(err));
  });
}

function stopBackend() {
  if (!backendProc || !backendProc.pid) return;
  if (process.platform === "win32") {
    exec(`taskkill /pid ${backendProc.pid} /T /F`);
  } else {
    backendProc.kill("SIGTERM");
  }
  backendProc = null;
}

function waitForBackend(retries = 45) {
  return new Promise((resolve, reject) => {
    const attempt = (left) => {
      http
        .get(`${BACKEND_URL}/health`, (res) => {
          if (res.statusCode === 200) {
            resolve();
          } else if (left > 0) {
            setTimeout(() => attempt(left - 1), 500);
          } else {
            reject(new Error("Backend did not become healthy."));
          }
        })
        .on("error", () => {
          if (left > 0) {
            setTimeout(() => attempt(left - 1), 500);
          } else {
            reject(new Error("Could not connect to local backend."));
          }
        });
    };
    attempt(retries);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 820,
    title: "Zuzuki 3D AI VTuber",
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  mainWindow.loadURL(BACKEND_URL);
}

function setupAutoUpdater() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.checkForUpdatesAndNotify();

  autoUpdater.on("update-downloaded", () => {
    dialog
      .showMessageBox(mainWindow, {
        type: "info",
        title: "Zuzuki Update Ready",
        message: "අලුත් Zuzuki update එකක් download වුණා! දැන් restart කරලා install කරමුද?",
        buttons: ["Restart & Update", "Later"],
      })
      .then((res) => {
        if (res.response === 0) {
          stopBackend();
          autoUpdater.quitAndInstall();
        }
      });
  });
}

app.whenReady().then(async () => {
  startBackend();
  try {
    await waitForBackend();
  } catch (err) {
    dialog.showErrorBox("Startup Timeout", String(err));
  }
  createWindow();
  setupAutoUpdater();
});

app.on("before-quit", () => {
  stopBackend();
});

app.on("window-all-closed", () => {
  stopBackend();
  app.quit();
});
