const Database = require('better-sqlite3');
const path = require('path');
const { app, ipcMain, dialog, shell, BrowserWindow } = require('electron');
const fs = require('fs');
const os = require('os');
const QRCode = require('qrcode');
const crypto = require('crypto');
const { migrate, getSchemaVersion, validateDatabaseFile } = require('./schema.cjs');
const sync = require('./sync.cjs');
const backup = require('./backup.cjs');
const { startLocalServer, createUploadLink, sanitizeFileName, PORT: SERVER_PORT } = require('./localServer.cjs');

let db;

function initDatabase() {
  const userDataPath = app.getPath('userData');
  const dbPath = path.join(userDataPath, 'psychology_dashboard.sqlite3');

  console.log('Main DB: Abrindo banco em', dbPath);

  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');

  // Migração segura (transação + cópia antes de alterar); ver electron/schema.cjs
  const backupDir = path.join(userDataPath, 'backups');
  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  migrate(db, { backupPath: path.join(backupDir, `pre_migracao_v${getSchemaVersion(db)}_${stamp}.sqlite3`) });

  syncRecurringSessions();
  syncBillingReminders();
  startLocalServer({ getDb: () => db, app, distDir: path.join(__dirname, '../dist') });
  scheduleAutomaticBackups();
}

ipcMain.handle('db-query', async (event, { sql, bind = [] }) => {
  return db.prepare(sql).all(bind);
});

ipcMain.handle('db-exec', async (event, { sql, bind = [] }) => {
  const result = db.prepare(sql).run(bind);
  return result;
});

ipcMain.handle('db-export', async (event) => {
  const { filePath } = await dialog.showSaveDialog({
    title: 'Exportar Banco de Dados',
    defaultPath: 'psychology_dashboard_backup.sqlite3',
    filters: [{ name: 'SQLite Database', extensions: ['sqlite3', 'db'] }]
  });
  if (filePath) {
    await db.backup(filePath);
    return { success: true, path: filePath };
  }
  return { success: false };
});

/** Substitui o banco em uso por outro arquivo, depois de conferi-lo e copiar o atual. */
async function importDatabaseFrom(sourcePath) {
  const userDataPath = app.getPath('userData');
  const dbPath = path.join(userDataPath, 'psychology_dashboard.sqlite3');
  // O banco em uso vai para a lista de cópias (Ajustes), de onde pode ser restaurado.
  const safetyDir = defaultBackupDir();
  fs.mkdirSync(safetyDir, { recursive: true });
  const backupPath = path.join(safetyDir, backup.fileNameFor(new Date(), backup.SAFETY_PREFIX));

  // Confere o arquivo ANTES de tocar no banco atual.
  const check = validateDatabaseFile(Database, sourcePath);
  if (!check.ok) return { success: false, error: check.error };

  // Uma cópia automática em andamento termina antes de o banco ser fechado.
  if (backupRunning) await backupRunning.catch(() => {});

  try {
    // Cópia consistente do banco atual (inclui o que ainda está no WAL).
    if (db) {
      await db.backup(backupPath);
      db.close();
    }

    // Restos do WAL do banco antigo não podem ser aplicados sobre o importado.
    for (const ext of ['-wal', '-shm']) {
      if (fs.existsSync(dbPath + ext)) fs.unlinkSync(dbPath + ext);
    }
    fs.copyFileSync(sourcePath, dbPath);

    initDatabase();

    return { success: true, backupPath };
  } catch (err) {
    console.error('Erro ao importar banco:', err);
    try { initDatabase(); } catch (e) { }
    return { success: false, error: err.message };
  }
}

ipcMain.handle('db-import', async (event) => {
  const { filePaths } = await dialog.showOpenDialog({
    title: 'Importar Banco de Dados',
    filters: [{ name: 'SQLite Database', extensions: ['sqlite3', 'db'] }],
    properties: ['openFile']
  });
  if (filePaths && filePaths.length > 0) return importDatabaseFrom(filePaths[0]);
  return { success: false };
});

ipcMain.handle('file-upload', async (event, { patientId, category = 'general' }) => {
  const { filePaths } = await dialog.showOpenDialog({
    title: 'Selecionar Documento',
    properties: ['openFile'],
    filters: [{ name: 'Documentos', extensions: ['pdf', 'doc', 'docx', 'jpg', 'png'] }]
  });

  if (filePaths && filePaths.length > 0) {
    const sourcePath = filePaths[0];
    const userDataPath = app.getPath('userData');
    const docsDir = path.join(userDataPath, 'patient_documents', path.basename(String(patientId)));

    if (!fs.existsSync(docsDir)) fs.mkdirSync(docsDir, { recursive: true });

    // Não sobrescreve um documento com o mesmo nome: "laudo (2).pdf"
    const cleanName = sanitizeFileName(path.basename(sourcePath));
    const ext = path.extname(cleanName);
    let destPath = path.join(docsDir, cleanName);
    for (let i = 2; fs.existsSync(destPath); i++) destPath = path.join(docsDir, `${cleanName.slice(0, cleanName.length - ext.length)} (${i})${ext}`);
    const fileName = path.basename(destPath);
    fs.copyFileSync(sourcePath, destPath);

    const id = require('crypto').randomUUID();
    db.prepare('INSERT INTO documents (id, patient_id, name, path, category) VALUES (?, ?, ?, ?, ?)').run(id, patientId, fileName, destPath, category);

    return { success: true, fileName };
  }
  return { success: false };
});

ipcMain.handle('file-open', async (event, { filePath }) => {
  const { shell } = require('electron');
  // Só abre arquivos guardados pelo próprio app (documentos dos pacientes).
  const docsRoot = path.join(app.getPath('userData'), 'patient_documents');
  const rel = path.relative(docsRoot, path.resolve(String(filePath || '')));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return { success: false, error: 'Arquivo fora da pasta de documentos' };
  }
  if (fs.existsSync(filePath)) {
    await shell.openPath(filePath);
    return { success: true };
  }
  return { success: false, error: 'Arquivo não encontrado' };
});

ipcMain.handle('file-delete', async (event, { id }) => {
  try {
    db.prepare('UPDATE documents SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?').run(id);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('get-lan-info', async (event, params = {}) => {
  const { patientId, category = 'general' } = params;
  const interfaces = os.networkInterfaces();
  const ips = [];

  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        ips.push(iface.address);
      }
    }
  }

  let localIp = ips.find(ip => ip.startsWith('192.168.')) ||
    ips.find(ip => ip.startsWith('10.')) ||
    ips.find(ip => ip.startsWith('172.')) ||
    ips[0] || '127.0.0.1';

  // Link com token temporário: o celular só consegue enviar para este paciente, por 30 minutos.
  const url = createUploadLink({ patientId, category, host: localIp });
  const qrCode = await QRCode.toDataURL(url);

  return { ip: localIp, port: SERVER_PORT, url, qrCode, expiresInMinutes: 30 };
});

function syncBillingReminders(patientId = null) {
  try {
    const r = sync.syncBillingReminders(db, { patientId });
    console.log(`[Sync] Acertos (${patientId || 'todos'}): ${r.created} criado(s), ${r.updated} atualizado(s), ${r.removed} recriado(s).`);
  } catch (err) {
    console.error('[Sync] Erro:', err);
  }
}

ipcMain.handle('sync-billing-reminders', async (event, params = {}) => {
  const { patientId } = params;
  syncBillingReminders(patientId);
  event.sender.send('refresh-data', { patientId });
  return { success: true };
});

ipcMain.handle('mark-billing-paid', async (event, { billingId, paymentMethod, amount }) => {
  try {
    const billing = db.prepare("SELECT * FROM billing_reminders WHERE id = ?").get(billingId);
    if (!billing) return { success: false, error: 'Cobrança não encontrada' };

    db.prepare(
      "UPDATE billing_reminders SET status = 'paid', paid_at = CURRENT_TIMESTAMP, payment_method = ?, amount = ? WHERE id = ?"
    ).run(paymentMethod || null, amount || billing.amount, billingId);

    const dObj = new Date(billing.due_date);
    const year = dObj.getFullYear();
    const month = dObj.getMonth();

    const monthStart = new Date(year, month, 1, 0, 0, 0).toISOString();
    const monthEnd = new Date(year, month + 1, 0, 23, 59, 59).toISOString();

    const updated = db.prepare(
      "UPDATE sessions SET payment_status = 'paid' WHERE patient_id = ? AND start_time BETWEEN ? AND ? AND payment_status = 'pending' AND deleted_at IS NULL AND (type IS NULL OR type = 'session') AND status != 'cancelled'"
    ).run(billing.patient_id, monthStart, monthEnd);

    console.log(`[Billing] Cobrança ${billingId} marcada como paga. ${updated.changes} sessões atualizadas.`);

    app.emit('refresh-patient-data', { patientId: billing.patient_id });

    return { success: true, sessionsUpdated: updated.changes };
  } catch (err) {
    console.error('[Billing] Erro:', err);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('revert-billing', async (event, { billingId }) => {
  try {
    const billing = db.prepare("SELECT * FROM billing_reminders WHERE id = ?").get(billingId);
    if (!billing) return { success: false, error: 'Cobrança não encontrada' };

    db.prepare("UPDATE billing_reminders SET status = 'pending', paid_at = NULL, payment_method = NULL WHERE id = ?").run(billingId);

    const dObj = new Date(billing.due_date);
    const year = dObj.getFullYear();
    const month = dObj.getMonth();
    const monthStart = new Date(year, month, 1, 0, 0, 0).toISOString();
    const monthEnd = new Date(year, month + 1, 0, 23, 59, 59).toISOString();

    db.prepare(
      "UPDATE sessions SET payment_status = 'pending' WHERE patient_id = ? AND start_time BETWEEN ? AND ? AND payment_status = 'paid' AND deleted_at IS NULL AND (type IS NULL OR type = 'session') AND status != 'cancelled'"
    ).run(billing.patient_id, monthStart, monthEnd);

    app.emit('refresh-patient-data', { patientId: billing.patient_id });
    return { success: true };
  } catch (err) {
    console.error('[Billing] Erro ao reverter:', err);
    return { success: false, error: err.message };
  }
});

function syncRecurringSessions() {
  try {
    const created = sync.syncRecurringSessions(db);
    if (created) console.log(`[Sync] ${created} sessão(ões) recorrente(s) criada(s).`);
  } catch (err) {
    console.error('[Sync] Erro ao sincronizar sessões recorrentes:', err);
  }
}

ipcMain.handle('sync-recurring-sessions', async (event) => {
  syncRecurringSessions();
  event.sender.send('refresh-data');
  return { success: true };
});

// ---------------------------------------------------------------------------
// Cópia automática diária (regras em electron/backup.cjs)
// ---------------------------------------------------------------------------

const BACKUP_KEYS = ['auto_backup_enabled', 'auto_backup_dir', 'last_auto_backup_at', 'last_auto_backup_error'];

const defaultBackupDir = () => path.join(app.getPath('userData'), 'backups');

const saveConfig = (key, value) =>
  db.prepare('INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)').run(key, value);

function backupSettings() {
  const rows = db.prepare(`SELECT key, value FROM config WHERE key IN (${BACKUP_KEYS.map(() => '?').join(', ')})`).all(BACKUP_KEYS);
  const c = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const defaultDir = defaultBackupDir();
  const customDir = c.auto_backup_dir || '';
  return {
    enabled: c.auto_backup_enabled !== 'false',
    customDir,
    defaultDir,
    dir: customDir || defaultDir,
    lastAt: c.last_auto_backup_at || null,
    lastError: c.last_auto_backup_error || null,
  };
}

function backupStatus() {
  const s = backupSettings();
  const dirs = [...new Set([s.dir, s.defaultDir])];
  const copies = dirs
    .flatMap((d) => backup.listBackups(d).map((b) => ({
      name: b.name,
      at: b.date.toISOString(),
      size: b.size,
      kind: b.kind,
      location: d === s.defaultDir ? 'app' : 'custom',
    })))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 6);
  return {
    enabled: s.enabled,
    dir: s.dir,
    usingDefault: !s.customDir,
    lastAt: s.lastAt,
    lastError: s.lastError,
    policy: backup.DEFAULT_POLICY,
    copies,
  };
}

function notifyBackupStatus() {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('backup-status');
  }
}

let backupRunning = null;

/** Faz a cópia do dia (ou já, com force). Nunca roda duas ao mesmo tempo. */
function runDailyBackup({ force = false } = {}) {
  if (backupRunning) return backupRunning;
  backupRunning = (async () => {
    const s = backupSettings();
    if (!force && (!s.enabled || !backup.isDue(s.lastAt))) return { success: true, skipped: true };

    // Pasta escolhida fora do ar (pen drive removido, nuvem desconectada): guarda na pasta do app.
    let target = s.dir;
    let warning = '';
    if (s.customDir) {
      const w = backup.checkWritable(s.customDir);
      if (!w.ok) {
        target = s.defaultDir;
        warning = `A pasta escolhida não estava disponível (${w.error}). A cópia foi salva na pasta do aplicativo.`;
      }
    }

    try {
      const created = await backup.createBackup(db, target, { Database });
      const removed = backup.pruneBackups(target);
      backup.cleanPartials(target);
      saveConfig('last_auto_backup_at', created.date.toISOString());
      saveConfig('last_auto_backup_error', warning);
      console.log(`[Backup] Cópia salva em ${created.path}${removed.length ? ` (${removed.length} antiga(s) descartada(s))` : ''}`);
      return { success: true };
    } catch (err) {
      console.error('[Backup] Falha na cópia automática:', err);
      try { saveConfig('last_auto_backup_error', `A última cópia falhou: ${err.message}`); } catch { /* banco fechado */ }
      return { success: false, error: err.message };
    } finally {
      notifyBackupStatus();
    }
  })().finally(() => { backupRunning = null; });
  return backupRunning;
}

let backupTimer = null;

/** Confere logo após abrir e depois a cada 30 min (o app costuma ficar aberto na bandeja por dias). */
function scheduleAutomaticBackups() {
  if (backupTimer) return;
  const tick = () => { if (db && db.open) runDailyBackup().catch(() => {}); };
  setTimeout(tick, 15_000);
  backupTimer = setInterval(tick, 30 * 60_000);
}

const withStatus = (result) => ({ ...result, status: backupStatus() });

ipcMain.handle('backup-status', () => backupStatus());

ipcMain.handle('backup-run', async () => withStatus(await runDailyBackup({ force: true })));

ipcMain.handle('backup-set-enabled', async (event, { enabled }) => {
  saveConfig('auto_backup_enabled', enabled ? 'true' : 'false');
  if (enabled) await runDailyBackup();
  return withStatus({ success: true });
});

ipcMain.handle('backup-choose-dir', async () => {
  const { filePaths, canceled } = await dialog.showOpenDialog({
    title: 'Pasta para as cópias automáticas',
    buttonLabel: 'Usar esta pasta',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (canceled || !filePaths?.length) return withStatus({ success: false, canceled: true });
  const dir = filePaths[0];
  const check = backup.checkWritable(dir);
  if (!check.ok) return withStatus({ success: false, error: check.error });
  saveConfig('auto_backup_dir', path.resolve(dir) === path.resolve(defaultBackupDir()) ? '' : dir);
  // Primeira cópia já na pasta nova, para confirmar que funciona.
  return withStatus(await runDailyBackup({ force: true }));
});

ipcMain.handle('backup-reset-dir', () => {
  saveConfig('auto_backup_dir', '');
  return withStatus({ success: true });
});

ipcMain.handle('backup-open-dir', async () => {
  const { dir } = backupSettings();
  fs.mkdirSync(dir, { recursive: true });
  const error = await shell.openPath(dir);
  return { success: !error, error: error || undefined };
});

ipcMain.handle('backup-restore', async (event, { location, name }) => {
  const s = backupSettings();
  const dir = location === 'custom' && s.customDir ? s.customDir : s.defaultDir;
  const fileName = path.basename(String(name || ''));
  const filePath = path.join(dir, fileName);
  if (!backup.isOwnBackup(fileName) || !fs.existsSync(filePath)) {
    return { success: false, error: 'Cópia não encontrada.' };
  }
  return importDatabaseFrom(filePath);
});

function getDb() {
  return db;
}

module.exports = { initDatabase, getDb };
