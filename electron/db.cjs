const Database = require('better-sqlite3');
const path = require('path');
const { app, ipcMain, dialog } = require('electron');
const fs = require('fs');
const os = require('os');
const QRCode = require('qrcode');
const crypto = require('crypto');
const { startLocalServer, createUploadLink, sanitizeFileName, PORT: SERVER_PORT } = require('./localServer.cjs');

let db;

function initDatabase() {
  const userDataPath = app.getPath('userData');
  const dbPath = path.join(userDataPath, 'psychology_dashboard.sqlite3');

  console.log('Main DB: Abrindo banco em', dbPath);

  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');

  // Adicionando colunas novas ao pacientes se não existirem
  db.exec(`
    CREATE TABLE IF NOT EXISTS patients (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        phone TEXT,
        email TEXT,
        session_value REAL,
        status TEXT DEFAULT 'active',
        cpf TEXT,
        birth_date TEXT,
        address TEXT,
        deleted_at DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        patient_id TEXT,
        start_time DATETIME,
        end_time DATETIME,
        status TEXT DEFAULT 'scheduled',
        payment_status TEXT DEFAULT 'pending',
        payment_value REAL,
        payment_method TEXT,
        notes TEXT,
        confirmed BOOLEAN DEFAULT 0,
        recurring_id TEXT,
        deleted_at DATETIME,
        FOREIGN KEY(patient_id) REFERENCES patients(id)
    );
    CREATE TABLE IF NOT EXISTS config (
        key TEXT PRIMARY KEY,
        value TEXT
    );
    CREATE TABLE IF NOT EXISTS medical_records (
        id TEXT PRIMARY KEY,
        patient_id TEXT,
        content TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        deleted_at DATETIME,
        FOREIGN KEY(patient_id) REFERENCES patients(id)
    );
    CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        patient_id TEXT,
        name TEXT,
        path TEXT,
        category TEXT DEFAULT 'general',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        deleted_at DATETIME,
        FOREIGN KEY(patient_id) REFERENCES patients(id)
    );
    CREATE TABLE IF NOT EXISTS billing_reminders (
        id TEXT PRIMARY KEY,
        patient_id TEXT NOT NULL,
        due_date TEXT NOT NULL,
        amount REAL DEFAULT 0,
        status TEXT DEFAULT 'pending',
        payment_method TEXT,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        paid_at DATETIME,
        deleted_at DATETIME,
        FOREIGN KEY(patient_id) REFERENCES patients(id)
    );
    CREATE TABLE IF NOT EXISTS custom_holidays (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        name TEXT NOT NULL,
        type TEXT DEFAULT 'municipal',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Migração manual de colunas (caso a tabela já exista sem elas)
  try { db.exec("ALTER TABLE patients ADD COLUMN status TEXT DEFAULT 'active'"); } catch (e) { }
  try { db.exec("ALTER TABLE patients ADD COLUMN cpf TEXT"); } catch (e) { }
  try { db.exec("ALTER TABLE patients ADD COLUMN birth_date TEXT"); } catch (e) { }
  try { db.exec("ALTER TABLE patients ADD COLUMN address TEXT"); } catch (e) { }
  try { db.exec("ALTER TABLE patients ADD COLUMN anamnesis TEXT"); } catch (e) { }
  try { db.exec("ALTER TABLE patients ADD COLUMN deleted_at DATETIME"); } catch (e) { }
  try { db.exec("ALTER TABLE documents ADD COLUMN category TEXT DEFAULT 'general'"); } catch (e) { }

  try { db.exec("ALTER TABLE sessions ADD COLUMN payment_value REAL"); } catch (e) { }
  try { db.exec("ALTER TABLE sessions ADD COLUMN payment_method TEXT"); } catch (e) { }
  try { db.exec("ALTER TABLE sessions ADD COLUMN notes TEXT"); } catch (e) { }
  try { db.exec("ALTER TABLE sessions ADD COLUMN confirmed BOOLEAN DEFAULT 0"); } catch (e) { }
  try { db.exec("ALTER TABLE sessions ADD COLUMN deleted_at DATETIME"); } catch (e) { }

  try { db.exec("ALTER TABLE patients ADD COLUMN payer_name TEXT"); } catch (e) { }
  try { db.exec("ALTER TABLE patients ADD COLUMN billing_cycle TEXT DEFAULT 'per_session'"); } catch (e) { }
  try { db.exec("ALTER TABLE patients ADD COLUMN billing_day INTEGER"); } catch (e) { }

  try { db.exec("ALTER TABLE sessions ADD COLUMN type TEXT DEFAULT 'session'"); } catch (e) { }
  try { db.exec("ALTER TABLE sessions ADD COLUMN recurrence_period TEXT"); } catch (e) { }

  migrateBillingToNewTable();
  syncRecurringSessions();
  syncBillingReminders();
  startLocalServer({ getDb: () => db, app, distDir: path.join(__dirname, '../dist') });
  runAutomaticBackup();
}

function migrateBillingToNewTable() {
  try {
    const oldBillings = db.prepare("SELECT * FROM sessions WHERE type = 'billing' AND deleted_at IS NULL").all();
    if (oldBillings.length > 0) {
      console.log(`[Migration] Migrando ${oldBillings.length} lembretes antigos para billing_reminders...`);
      for (const b of oldBillings) {
        const exists = db.prepare("SELECT id FROM billing_reminders WHERE patient_id = ? AND due_date = ?").get(b.patient_id, b.start_time);
        if (!exists) {
          db.prepare(
            "INSERT INTO billing_reminders (id, patient_id, due_date, amount, status, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
          ).run(crypto.randomUUID(), b.patient_id, b.start_time, b.payment_value || 0, b.payment_status === 'paid' ? 'paid' : 'pending', b.notes, b.start_time);
        }
      }
      db.prepare("DELETE FROM sessions WHERE type = 'billing'").run();
      console.log(`[Migration] Migração concluída.`);
    }
  } catch (err) {
    console.error('[Migration] Erro:', err);
  }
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

    try {
      if (db) {
        db.close();
      }

      if (fs.existsSync(dbPath)) {
        fs.copyFileSync(dbPath, backupPath);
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
  console.log(`[Sync] Iniciando para patientId: ${patientId || 'TODOS'}`);

  try {
    if (patientId) {
      const del = db.prepare("DELETE FROM billing_reminders WHERE patient_id = ? AND status = 'pending' AND deleted_at IS NULL").run(patientId);
      console.log(`[Sync] Removidos ${del.changes} lembretes pendentes.`);
    } else {
      const now = new Date().toISOString();
      const del = db.prepare("DELETE FROM billing_reminders WHERE status = 'pending' AND due_date >= ? AND deleted_at IS NULL").run(now);
      console.log(`[Sync] Global: Removidos ${del.changes} lembretes.`);
    }

    const patients = patientId
      ? db.prepare("SELECT * FROM patients WHERE id = ? AND billing_cycle = 'monthly' AND billing_day IS NOT NULL AND billing_day > 0").all(patientId)
      : db.prepare("SELECT * FROM patients WHERE billing_cycle = 'monthly' AND billing_day IS NOT NULL AND billing_day > 0").all();

    console.log(`[Sync] ${patients.length} paciente(s) com faturamento mensal.`);

    const now = new Date();
    for (const p of patients) {
      for (let i = 0; i < 6; i++) {
        const firstOfTarget = new Date(now.getFullYear(), now.getMonth() + i, 1);
        const lastDay = new Date(firstOfTarget.getFullYear(), firstOfTarget.getMonth() + 1, 0).getDate();
        const day = Math.min(p.billing_day, lastDay);

        const reminderDate = new Date(firstOfTarget.getFullYear(), firstOfTarget.getMonth(), day, 9, 0, 0);
        const isoStr = reminderDate.toISOString();

        const yy = firstOfTarget.getFullYear();
        const mm = String(firstOfTarget.getMonth() + 1).padStart(2, '0');
        const searchPrefix = `${yy}-${mm}`;

        const existing = db.prepare(
          "SELECT id FROM billing_reminders WHERE patient_id = ? AND due_date LIKE ? AND deleted_at IS NULL"
        ).get(p.id, searchPrefix + '%');

        const monthStart = new Date(firstOfTarget.getFullYear(), firstOfTarget.getMonth(), 1).toISOString();
        const monthEnd = new Date(firstOfTarget.getFullYear(), firstOfTarget.getMonth() + 1, 0, 23, 59, 59).toISOString();
        const sessionsInMonth = db.prepare(
          "SELECT SUM(payment_value) as total, COUNT(*) as count FROM sessions WHERE patient_id = ? AND start_time BETWEEN ? AND ? AND deleted_at IS NULL AND (type IS NULL OR type = 'session') AND status != 'cancelled'"
        ).get(p.id, monthStart, monthEnd);

        const amount = sessionsInMonth?.total || 0;
        const notes = `Acerto Mensal - ${sessionsInMonth?.count || 0} sessão(ões)`;

        if (!existing) {
          db.prepare(
            "INSERT INTO billing_reminders (id, patient_id, due_date, amount, status, notes) VALUES (?, ?, ?, ?, ?, ?)"
          ).run(crypto.randomUUID(), p.id, isoStr, amount, 'pending', notes);
        } else {
          db.prepare(
            "UPDATE billing_reminders SET amount = ?, notes = ? WHERE id = ? AND status = 'pending'"
          ).run(amount, notes, existing.id);
        }
      }
    }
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
  console.log('[Sync] Sincronizando sessões recorrentes...');
  try {
    const endOfNextMonth = new Date();
    endOfNextMonth.setMonth(endOfNextMonth.getMonth() + 2);
    endOfNextMonth.setDate(0);
    endOfNextMonth.setHours(23, 59, 59, 999);

    const recurringSeries = db.prepare(`
      SELECT DISTINCT recurring_id, recurrence_period, patient_id, payment_value, notes
      FROM sessions
      WHERE recurring_id IS NOT NULL 
      AND recurrence_period IS NOT NULL
      AND deleted_at IS NULL
    `).all();

    for (const series of recurringSeries) {
      let lastSession = db.prepare(`
        SELECT start_time 
        FROM sessions 
        WHERE recurring_id = ? 
        ORDER BY start_time DESC 
        LIMIT 1
      `).get(series.recurring_id);

      if (!lastSession) continue;

      let nextStartTime = new Date(lastSession.start_time);

      while (nextStartTime < endOfNextMonth) {
        if (series.recurrence_period === 'weekly') {
          nextStartTime.setDate(nextStartTime.getDate() + 7);
        } else if (series.recurrence_period === 'biweekly') {
          nextStartTime.setDate(nextStartTime.getDate() + 14);
        } else if (series.recurrence_period === 'monthly') {
          nextStartTime.setMonth(nextStartTime.getMonth() + 1);
        } else {
          break;
        }

        if (nextStartTime > endOfNextMonth) break;

        const isoStr = nextStartTime.toISOString();
        // Aqui verificamos se já existe (não deletada) antes de inserir
        const exists = db.prepare(`
          SELECT id FROM sessions 
          WHERE recurring_id = ? 
          AND start_time = ?
        `).get(series.recurring_id, isoStr);

        if (!exists) {
          db.prepare(`
            INSERT INTO sessions (id, patient_id, start_time, status, payment_value, recurring_id, recurrence_period, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            crypto.randomUUID(),
            series.patient_id,
            isoStr,
            'scheduled',
            series.payment_value,
            series.recurring_id,
            series.recurrence_period,
            series.notes
          );
          console.log(`[Sync] Sessão recorrente criada: ${series.recurring_id} em ${isoStr}`);
        }
      }
    }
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
