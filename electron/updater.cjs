/*
 * Atualização automática pelas releases do GitHub (electron-updater).
 * Só roda no app instalado. Baixa em segundo plano e avisa a interface;
 * a instalação acontece ao fechar o app ou quando o usuário pede.
 */
const { app, ipcMain } = require('electron');

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000; // a cada 6 horas

function setupAutoUpdater(getWindow) {
  let autoUpdater;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (err) {
    console.error('Updater: electron-updater indisponível:', err.message);
    return;
  }

  const send = (status) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send('update-status', status);
  };

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('update-available', (info) => send({ state: 'available', version: info.version }));
  autoUpdater.on('download-progress', (p) => send({ state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => send({ state: 'ready', version: info.version }));
  autoUpdater.on('error', (err) => {
    // Sem internet ou sem release publicada: o app segue funcionando normalmente.
    console.warn('Updater:', err && err.message);
    send({ state: 'error' });
  });

  ipcMain.handle('install-update', () => {
    app.isQuitting = true;
    autoUpdater.quitAndInstall(true, true);
  });

  const check = () => autoUpdater.checkForUpdates().catch((err) => console.warn('Updater:', err && err.message));
  setTimeout(check, 15_000);
  setInterval(check, CHECK_EVERY_MS);
}

module.exports = { setupAutoUpdater };
