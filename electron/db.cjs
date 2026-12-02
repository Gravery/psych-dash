const Database = require('better-sqlite3');
const path = require('path');
const { app, ipcMain, dialog } = require('electron');
const fs = require('fs');
const os = require('os');
const QRCode = require('qrcode');
const crypto = require('crypto');
const { migrate, getSchemaVersion, validateDatabaseFile } = require('./schema.cjs');
const sync = require('./sync.cjs');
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
  runAutomaticBackup();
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

ipcMain.handle('db-import', async (event) => {
  const { filePaths } = await dialog.showOpenDialog({
    title: 'Importar Banco de Dados',
    filters: [{ name: 'SQLite Database', extensions: ['sqlite3', 'db'] }],
    properties: ['openFile']
  });

  if (filePaths && filePaths.length > 0) {
    const sourcePath = filePaths[0];
    const userDataPath = app.getPath('userData');
    const dbPath = path.join(userDataPath, 'psychology_dashboard.sqlite3');
    const backupPath = path.join(userDataPath, `backup_${Date.now()}.sqlite3`);

    // Confere o arquivo ANTES de tocar no banco atual.
    const check = validateDatabaseFile(Database, sourcePath);
    if (!check.ok) return { success: false, error: check.error };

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

function runAutomaticBackup() {
  try {
    const userDataPath = app.getPath('userData');
    const dbPath = path.join(userDataPath, 'psychology_dashboard.sqlite3');
    if (!fs.existsSync(dbPath)) return;

    const backupDir = path.join(userDataPath, 'backups');
    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true });
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = path.join(backupDir, `psychology_dashboard_backup_${timestamp}.sqlite3`);

    console.log('[Backup] Iniciando backup automático seguro...');
    db.backup(backupPath)
      .then(() => {
        console.log(`[Backup] Backup concluído com sucesso em: ${backupPath}`);
        
        // Limpa arquivos antigos para reter apenas as últimas 5 cópias
        const files = fs.readdirSync(backupDir)
          .filter(file => file.startsWith('psychology_dashboard_backup_') && file.endsWith('.sqlite3'))
          .map(file => ({
            name: file,
            path: path.join(backupDir, file),
            time: fs.statSync(path.join(backupDir, file)).mtime.getTime()
          }))
          .sort((a, b) => b.time - a.time);

        if (files.length > 5) {
          const toDelete = files.slice(5);
          for (const f of toDelete) {
            fs.unlinkSync(f.path);
            console.log(`[Backup] Cópia antiga descartada: ${f.name}`);
          }
        }
      })
      .catch(err => {
        console.error('[Backup] Falha ao executar db.backup():', err);
      });
  } catch (err) {
    console.error('[Backup] Erro crítico no fluxo de backup:', err);
  }
}

function getDb() {
  return db;
}

module.exports = { initDatabase, getDb, runAutomaticBackup };
