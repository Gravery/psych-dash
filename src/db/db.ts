import initSqlJs, { type Database, type SqlValue } from 'sql.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';
import localforage from 'localforage';
import type { Row } from '../types/models';

/*
 * Três modos de acesso ao banco:
 * - Electron: SQLite nativo via IPC (padrão do app instalado).
 * - Modo navegador: servidor local do app (127.0.0.1:3001), autenticado por um
 *   token entregue no endereço que o próprio app abre (#token=...).
 * - Navegador sem o app: sql.js com o banco guardado no IndexedDB.
 */

const isElectron = window.electronAPI !== undefined;
const LOCAL_API = 'http://127.0.0.1:3001/api/db';
const DB_STORAGE_KEY = 'psychology_dashboard_db';
const TOKEN_KEY = 'psychdash_token';

let webDB: Database | null = null;
let useLocalServer = false;

/** Lê o token do fragmento (#token=...), guarda na sessão e limpa a barra de endereço. */
const readLocalToken = (): string | null => {
  const match = window.location.hash.match(/token=([a-f0-9]{64})/);
  if (match) {
    sessionStorage.setItem(TOKEN_KEY, match[1]);
    history.replaceState(null, '', window.location.pathname + window.location.search);
    return match[1];
  }
  return sessionStorage.getItem(TOKEN_KEY);
};

const callLocalServer = async (action: 'query' | 'exec', sql: string, bind: unknown[]) => {
  const token = sessionStorage.getItem(TOKEN_KEY) || '';
  const response = await fetch(LOCAL_API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-PsychDash-Token': token },
    body: JSON.stringify({ action, sql, bind }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error || `Servidor local respondeu ${response.status}`);
  return data;
};

export const initDB = async () => {
  if (isElectron) {
    console.log('DB: Usando SQLite Nativo via IPC (App Mode)');
    return true;
  }

  if (readLocalToken()) {
    try {
      await callLocalServer('query', 'SELECT 1', []);
      useLocalServer = true;
      console.log('DB: Servidor local do app conectado.');
      return true;
    } catch {
      console.log('DB: Servidor local indisponível. Usando armazenamento do navegador.');
    }
  }

  if (webDB) return true;

  try {
    const SQL = await initSqlJs({ locateFile: () => sqlWasmUrl });
    const savedDb: Uint8Array | null = await localforage.getItem(DB_STORAGE_KEY);

    if (savedDb) {
      webDB = new SQL.Database(savedDb);
      // Colunas novas em bancos do navegador criados por versões anteriores.
      for (const sql of ['ALTER TABLE sessions ADD COLUMN confirmation_sent_at DATETIME']) {
        try { webDB.run(sql); } catch { /* já existe */ }
      }
    } else {
      webDB = new SQL.Database();
      webDB.run(`
        CREATE TABLE IF NOT EXISTS patients (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT, email TEXT,
            session_value REAL, status TEXT DEFAULT 'active', cpf TEXT,
            birth_date TEXT, address TEXT, anamnesis TEXT, payer_name TEXT,
            billing_cycle TEXT DEFAULT 'per_session', billing_day INTEGER, deleted_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS sessions (
            id TEXT PRIMARY KEY, patient_id TEXT, start_time DATETIME, end_time DATETIME,
            status TEXT DEFAULT 'scheduled', payment_status TEXT DEFAULT 'pending',
            payment_value REAL, payment_method TEXT, notes TEXT, confirmed BOOLEAN DEFAULT 0, confirmation_sent_at DATETIME,
            recurring_id TEXT, recurrence_period TEXT, type TEXT DEFAULT 'session', deleted_at DATETIME,
            FOREIGN KEY(patient_id) REFERENCES patients(id)
        );
        CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT);
        CREATE TABLE IF NOT EXISTS medical_records (
            id TEXT PRIMARY KEY, patient_id TEXT, content TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP, deleted_at DATETIME,
            FOREIGN KEY(patient_id) REFERENCES patients(id)
        );
        CREATE TABLE IF NOT EXISTS documents (
            id TEXT PRIMARY KEY, patient_id TEXT, name TEXT, path TEXT, category TEXT DEFAULT 'general',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP, deleted_at DATETIME
        );
        CREATE TABLE IF NOT EXISTS billing_reminders (
            id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, due_date TEXT NOT NULL,
            amount REAL DEFAULT 0, status TEXT DEFAULT 'pending', payment_method TEXT,
            notes TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            paid_at DATETIME, deleted_at DATETIME,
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
      await syncWebDB();
    }
    return true;
  } catch (err) {
    console.error('DB Web: Falha na inicialização do Fallback:', err);
    return false;
  }
};

const syncWebDB = async () => {
  if (!webDB || isElectron || useLocalServer) return;
  await localforage.setItem(DB_STORAGE_KEY, webDB.export());
};

let initPromise: Promise<boolean> | null = null;
/** Garante que o modo (servidor local ou navegador) já foi decidido antes da 1ª consulta. */
const ensureInit = () => {
  if (!initPromise) initPromise = initDB();
  return initPromise;
};

const getWebDB = async (): Promise<Database> => {
  if (!webDB) await initDB();
  if (!webDB) throw new Error('Banco do navegador indisponível.');
  return webDB;
};

export const execSQL = async (sql: string, bind: unknown[] = []): Promise<unknown> => {
  if (window.electronAPI) return window.electronAPI.db.exec(sql, bind);
  await ensureInit();
  if (useLocalServer) return callLocalServer('exec', sql, bind);
  const db = await getWebDB();
  db.run(sql, bind as SqlValue[]);
  await syncWebDB();
  return { changes: db.getRowsModified() };
};

/** Consulta tipada: `await querySQL<Patient>('SELECT * FROM patients')`. */
export const querySQL = async <T = Row>(sql: string, bind: unknown[] = []): Promise<T[]> => {
  if (window.electronAPI) return ((await window.electronAPI.db.query(sql, bind)) || []) as T[];
  await ensureInit();
  if (useLocalServer) return ((await callLocalServer('query', sql, bind)) || []) as T[];
  const db = await getWebDB();
  const stmt = db.prepare(sql);
  const rows: T[] = [];
  stmt.bind(bind as SqlValue[]);
  while (stmt.step()) rows.push(stmt.getAsObject() as T);
  stmt.free();
  return rows;
};

export const exportDB = async (): Promise<{ success: boolean; path?: string; canceled?: boolean } | undefined> => {
  if (window.electronAPI) return window.electronAPI.db.export();
  if (useLocalServer) {
    alert('A exportação deve ser realizada através do Aplicativo Desktop.');
    return { success: false };
  }
  const db = await getWebDB();
  const blob = new Blob([db.export() as BlobPart], { type: 'application/x-sqlite3' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'psychology_dashboard_web.sqlite3';
  a.click();
  URL.revokeObjectURL(url);
  return { success: true };
};

export default { init: initDB, exec: execSQL, query: querySQL, export: exportDB };
