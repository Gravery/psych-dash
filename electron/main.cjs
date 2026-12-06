const { app, BrowserWindow, Tray, Menu, ipcMain, shell, nativeImage } = require('electron');

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
  process.exit(0);
}
const path = require('path');
const { initDatabase, getDb } = require('./db.cjs');
const { browserModeUrl } = require('./localServer.cjs');
const { setupAutoUpdater } = require('./updater.cjs');
const isDev = process.env.NODE_ENV === 'development';

let mainWin;
let tray;

/** Links que o app pode abrir fora dele (o resto é bloqueado). */
const EXTERNAL_ALLOWED = [/^https:\/\/wa\.me\//, /^https:\/\/web\.whatsapp\.com\//, /^whatsapp:\/\/send\?/];

function createWindow(show = true) {
  mainWin = new BrowserWindow({
    width: 1200,
    height: 1000,
    show: show,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.cjs'),
      webSecurity: true,
      spellcheck: false,
    },
    icon: path.join(__dirname, '../public/favicon.svg'),
  });

  // window.open do app: WhatsApp vai para o navegador/aplicativo do sistema; nada abre dentro do app.
  mainWin.webContents.setWindowOpenHandler(({ url }) => {
    if (EXTERNAL_ALLOWED.some((re) => re.test(url))) shell.openExternal(url);
    return { action: 'deny' };
  });

  if (isDev) {
    mainWin.loadURL('http://localhost:5173');
    if (show) mainWin.webContents.openDevTools();
  } else {
    mainWin.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWin.on('close', (event) => {
    if (!app.isQuitting) {
      event.preventDefault();
      mainWin.hide();
    }
    return false;
  });
}

app.on('second-instance', (event, commandLine, workingDirectory) => {
  if (mainWin) {
    if (mainWin.isMinimized()) mainWin.restore();
    mainWin.show();
    mainWin.focus();
  }
});

app.whenReady().then(() => {
  try {
    initDatabase();
    createTray();
    createWindow(true);
    if (!isDev && app.isPackaged) setupAutoUpdater(() => mainWin);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow(true);
      else if (mainWin) mainWin.show();
    });
  } catch (err) {
    console.error('Main: Erro crítico na inicialização:', err.message);
  }
}).catch(err => {
  console.error('Main: Rejeição não tratada no app.whenReady:', err);
});

function createTray() {
  try {
    const iconPath = path.join(__dirname, '../public/favicon.svg');
    let trayIcon;

    try {
      trayIcon = nativeImage.createFromPath(iconPath);
      if (trayIcon.isEmpty()) throw new Error('Empty icon');
    } catch (e) {
      // Fallback 16x16 PNG azul sólido
      const base64Icon = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAEUlEQVR42mNk+M9AHGA0EAQAABCFAEE9y7XAAAAAAElFTkSuQmCC';
      trayIcon = nativeImage.createFromBuffer(Buffer.from(base64Icon, 'base64'));
    }

    tray = new Tray(trayIcon);
    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Abrir PsychDash', click: () => {
          if (!mainWin) createWindow();
          else mainWin.show();
        }
      },
      {
        label: 'Modo Navegador', click: () => {
          shell.openExternal(browserModeUrl(isDev ? 'http://localhost:5173/' : null));
        }
      },
      { type: 'separator' },
      {
        label: 'Sair', click: () => {
          app.isQuitting = true;
          app.quit();
        }
      }
    ]);
    tray.setToolTip('PsychDash Server');
    tray.setContextMenu(contextMenu);
    tray.on('double-click', () => {
      if (mainWin) mainWin.show();
      else createWindow();
    });
  } catch (err) {
    console.error('Main: Erro ao criar Tray:', err.message);
  }
}

ipcMain.handle('app-version', () => app.getVersion());

ipcMain.handle('update-app-settings', async (event, { startWithWindows }) => {
  try {
    app.setLoginItemSettings({
      openAtLogin: startWithWindows,
      path: app.getPath('exe')
    });
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

process.env['ELECTRON_DISABLE_SECURITY_WARNINGS'] = 'true';

app.on('refresh-patient-data', (data) => {
  if (mainWin && !mainWin.isDestroyed()) {
    mainWin.webContents.send('refresh-data', data);
  }
});
