// main.js — Electron entry point for Unified Hub
const { app, BrowserWindow, ipcMain } = require('electron');
const { spawn }                        = require('child_process');
const path                             = require('path');
const http                             = require('http');

const PYTHON_HOST      = 'localhost';
const PYTHON_PORT      = 8080;
const POLL_INTERVAL_MS = 500;
const MAX_WAIT_MS      = 30000;

let mainWindow    = null;
let pythonProcess = null;

// ── 1. Spawn the Python backend ───────────────────────────────────────────────
function startPython() {
  const pythonExe  = process.platform === 'win32' ? 'python' : 'python3';
  const scriptPath = path.join(__dirname, 'main.py');

  console.log(`[Electron] Launching Python: ${pythonExe} ${scriptPath}`);

  pythonProcess = spawn(pythonExe, [scriptPath], {
    cwd: __dirname,
    stdio: 'inherit',
    detached: false,
  });

  pythonProcess.on('error', (err) => {
    console.error('[Electron] Failed to start Python process:', err.message);
  });

  pythonProcess.on('exit', (code) => {
    console.log(`[Electron] Python process exited with code ${code}`);
    pythonProcess = null;
  });
}

// ── 2. Poll until the Eel HTTP server responds ────────────────────────────────
function waitForServer(url, timeout) {
  return new Promise((resolve, reject) => {
    const start    = Date.now();
    const interval = setInterval(() => {
      http.get(url, () => {
        clearInterval(interval);
        resolve();
      }).on('error', () => {
        if (Date.now() - start > timeout) {
          clearInterval(interval);
          reject(new Error(`Python server did not start within ${timeout / 1000}s`));
        }
      });
    }, POLL_INTERVAL_MS);
  });
}

// ── 3. Create the Electron window ─────────────────────────────────────────────
function createWindow() {
  mainWindow = new BrowserWindow({
    width:     1280,
    height:    800,
    minWidth:  900,
    minHeight: 600,
    frame:     false,
    backgroundColor: '#0f1114',
    show: false,
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: {
      preload:          path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration:  false,
    },
  });

  const serverUrl = `http://${PYTHON_HOST}:${PYTHON_PORT}`;
  console.log('[Electron] Waiting for Python server at', serverUrl);

  waitForServer(serverUrl, MAX_WAIT_MS)
    .then(() => {
      console.log('[Electron] Server ready — loading UI');
      mainWindow.loadURL(serverUrl);
      mainWindow.once('ready-to-show', () => mainWindow.show());
    })
    .catch((err) => {
      console.error('[Electron]', err.message);
      mainWindow.loadURL(
        'data:text/html,<body style="background:#0f1114;color:#e74c3c;font-family:sans-serif;padding:40px">' +
        '<h2>⚠ Could not connect to Unified Hub backend</h2>' +
        '<p>Python failed to start. Check your terminal for errors.</p></body>'
      );
      mainWindow.once('ready-to-show', () => mainWindow.show());
    });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// ── 4. IPC — custom window control buttons ────────────────────────────────────
ipcMain.on('win-minimize', () => mainWindow && mainWindow.minimize());
ipcMain.on('win-maximize', () => {
  if (!mainWindow) return;
  mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize();
});
ipcMain.on('win-close', () => app.quit());

// ── 5. App lifecycle ──────────────────────────────────────────────────────────
app.whenReady().then(() => {
  // Makes the taskbar, system menus, and Alt+Tab say "Unified Hub" in dev mode
  app.setName('Unified Hub');

  startPython();
  createWindow();
});

app.on('before-quit', () => {
  if (pythonProcess) {
    console.log('[Electron] Killing Python process...');
    try {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', pythonProcess.pid.toString(), '/f', '/t']);
      } else {
        pythonProcess.kill('SIGTERM');
      }
    } catch (e) {
      console.error('[Electron] Error killing Python:', e.message);
    }
    pythonProcess = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
