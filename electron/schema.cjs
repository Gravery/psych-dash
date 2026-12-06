// Estrutura do banco e migração entre versões do app.
//
// Regras de segurança da migração:
// - Só acrescenta: cria tabelas/colunas que faltam, nunca apaga nem renomeia.
// - Tudo numa transação: se algo falhar, o banco volta exatamente como estava.
// - Antes de migrar um banco com dados, grava uma cópia completa (VACUUM INTO).
// - A versão fica em PRAGMA user_version. Um banco de versão MAIS NOVA que o app
//   (por exemplo, ao voltar para um instalador antigo) não é alterado.

const SCHEMA_VERSION = 7;

/*
 * Histórico:
 * 0 - bancos anteriores ao controle de versão (todas as versões até 1.4.x)
 * 1 - tabelas base (patients, sessions, config, medical_records, documents)
 * 2 - documents.category
 * 3 - cobrança: billing_reminders, patients.payer_name/billing_cycle/billing_day, sessions.type
 * 4 - sessions.recurrence_period
 * 5 - custom_holidays
 * 6 - billing_reminders.source ('auto' gerado pelo app | 'manual' criado pela pessoa)
 * 7 - sessions.confirmation_sent_at (quando a mensagem de confirmação foi enviada)
 */

const CREATE_TABLES = `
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
      confirmation_sent_at DATETIME,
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
      source TEXT DEFAULT 'manual',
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
`;

/** Colunas acrescentadas ao longo das versões (bancos antigos podem não ter). */
const ADDED_COLUMNS = {
  patients: [
    ['status', "TEXT DEFAULT 'active'"],
    ['cpf', 'TEXT'],
    ['birth_date', 'TEXT'],
    ['address', 'TEXT'],
    ['anamnesis', 'TEXT'],
    ['deleted_at', 'DATETIME'],
    ['payer_name', 'TEXT'],
    ['billing_cycle', "TEXT DEFAULT 'per_session'"],
    ['billing_day', 'INTEGER'],
  ],
  sessions: [
    ['end_time', 'DATETIME'],
    ['payment_value', 'REAL'],
    ['payment_method', 'TEXT'],
    ['notes', 'TEXT'],
    ['confirmed', 'BOOLEAN DEFAULT 0'],
    ['recurring_id', 'TEXT'],
    ['deleted_at', 'DATETIME'],
    ['type', "TEXT DEFAULT 'session'"],
    ['recurrence_period', 'TEXT'],
    ['confirmation_sent_at', 'DATETIME'],
  ],
  documents: [['category', "TEXT DEFAULT 'general'"]],
  medical_records: [['deleted_at', 'DATETIME']],
  billing_reminders: [['source', "TEXT DEFAULT 'manual'"]],
};

const USER_TABLES = ['patients', 'sessions', 'medical_records', 'documents', 'billing_reminders', 'config', 'custom_holidays'];

const tableExists = (db, table) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);

const columnsOf = (db, table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));

const getSchemaVersion = (db) => db.pragma('user_version', { simple: true });

/** Há dados de verdade no banco (algo que valha uma cópia antes de migrar)? */
function hasUserData(db) {
  return USER_TABLES.some((t) => tableExists(db, t) && db.prepare(`SELECT 1 FROM ${t} LIMIT 1`).get());
}

/** Lembretes de cobrança antigos eram gravados como sessões com type = 'billing'. */
function migrateLegacyBillings(db, newId) {
  if (!columnsOf(db, 'sessions').has('type')) return 0;
  const old = db.prepare("SELECT * FROM sessions WHERE type = 'billing' AND deleted_at IS NULL").all();
  const exists = db.prepare('SELECT id FROM billing_reminders WHERE patient_id = ? AND due_date = ?');
  const insert = db.prepare(
    'INSERT INTO billing_reminders (id, patient_id, due_date, amount, status, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  let moved = 0;
  for (const b of old) {
    if (!exists.get(b.patient_id, b.start_time)) {
      insert.run(newId(), b.patient_id, b.start_time, b.payment_value || 0, b.payment_status === 'paid' ? 'paid' : 'pending', b.notes, b.start_time);
      moved++;
    }
  }
  db.prepare("DELETE FROM sessions WHERE type = 'billing'").run();
  return moved;
}

/**
 * Leva o banco à versão atual. Retorna o que foi feito.
 * @param {import('better-sqlite3').Database} db
 * @param {{ backupPath?: string, newId?: () => string, log?: (msg: string) => void }} [opts]
 */
function migrate(db, opts = {}) {
  const newId = opts.newId || (() => require('crypto').randomUUID());
  const log = opts.log || ((msg) => console.log(msg));
  const from = getSchemaVersion(db);

  if (from > SCHEMA_VERSION) {
    log(`[Migration] Banco na versão ${from}, mais nova que este app (${SCHEMA_VERSION}). Nada foi alterado.`);
    return { from, to: from, changed: false, newer: true };
  }
  if (from === SCHEMA_VERSION) return { from, to: from, changed: false };

  let backup = null;
  if (opts.backupPath && hasUserData(db)) {
    db.prepare('VACUUM INTO ?').run(opts.backupPath);
    backup = opts.backupPath;
    log(`[Migration] Cópia de segurança antes da migração: ${backup}`);
  }

  let addedColumns = 0;
  let movedBillings = 0;
  db.transaction(() => {
    db.exec(CREATE_TABLES);
    for (const [table, cols] of Object.entries(ADDED_COLUMNS)) {
      const have = columnsOf(db, table);
      for (const [name, def] of cols) {
        if (!have.has(name)) {
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
          addedColumns++;
        }
      }
    }
    movedBillings = migrateLegacyBillings(db, newId);
    if (from < 6) {
      // Lembretes que o próprio app gerou (acerto mensal) podem ser recriados pela sincronização;
      // os criados pela pessoa (avulsos) nunca são apagados automaticamente.
      db.exec("UPDATE billing_reminders SET source = 'auto' WHERE notes LIKE 'Acerto Mensal - %'");
    }
    db.pragma(`user_version = ${SCHEMA_VERSION}`);
  })();

  log(`[Migration] Banco migrado da versão ${from} para ${SCHEMA_VERSION} (${addedColumns} coluna(s), ${movedBillings} lembrete(s) movido(s)).`);
  return { from, to: SCHEMA_VERSION, changed: true, backup, addedColumns, movedBillings };
}

/**
 * Confere se um arquivo é um banco válido do psychdash antes de importar.
 * @returns {{ ok: true, version: number } | { ok: false, error: string }}
 */
function validateDatabaseFile(Database, filePath) {
  let src;
  try {
    src = new Database(filePath, { readonly: true, fileMustExist: true });
    const integrity = src.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') return { ok: false, error: 'O arquivo está corrompido.' };
    for (const t of ['patients', 'sessions']) {
      if (!tableExists(src, t)) return { ok: false, error: 'O arquivo não é um backup do Psychdash.' };
    }
    const version = getSchemaVersion(src);
    if (version > SCHEMA_VERSION) {
      return { ok: false, error: 'Este backup foi feito por uma versão mais nova do app. Atualize o Psychdash antes de importar.' };
    }
    return { ok: true, version };
  } catch {
    return { ok: false, error: 'Não foi possível ler o arquivo como banco de dados.' };
  } finally {
    try { src && src.close(); } catch { /* já fechado */ }
  }
}

module.exports = { SCHEMA_VERSION, CREATE_TABLES, ADDED_COLUMNS, migrate, getSchemaVersion, columnsOf, tableExists, hasUserData, validateDatabaseFile };
