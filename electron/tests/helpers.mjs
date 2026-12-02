// Utilitários dos testes de migração: monta bancos como cada versão antiga do
// app os deixava, preenche com dados realistas e tira "fotografias" para comparar.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
export const Database = require('better-sqlite3');
export const schema = require('../schema.cjs');
export const sync = require('../sync.cjs');

const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));

/** Versões publicadas, da mais antiga à mais nova (esquemas extraídos do git). */
export const HISTORICAL = ['v1-abr2026', 'v2-abr2026', 'v3-abr2026', 'v4-mai2026', 'v5-set2026'];

/** Versões especiais montadas aqui mesmo (não vieram de um commit). */
export const SYNTHETIC = ['v0-pre-historico', 'v3-lembretes-como-sessoes'];

export const ALL_VERSIONS = [...SYNTHETIC.slice(0, 1), ...HISTORICAL, SYNTHETIC[1]];

export function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'psychdash-mig-'));
}

/** Executa um script SQL ignorando ALTER TABLE que falham, como o app fazia. */
function runLikeOldApp(db, sql) {
  const statements = sql
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const st of statements) {
    try {
      db.exec(st);
    } catch (e) {
      if (!/^ALTER TABLE/i.test(st)) throw e;
    }
  }
}

/** Cria um banco no formato de uma versão antiga. */
export function createVersionDb(version, file = ':memory:') {
  const db = new Database(file);
  if (HISTORICAL.includes(version)) {
    runLikeOldApp(db, fs.readFileSync(path.join(FIXTURES, `${version}.sql`), 'utf8'));
  } else if (version === 'v0-pre-historico') {
    // Antes do primeiro commit: tabelas mínimas, sem as colunas acrescentadas depois.
    db.exec(`
      CREATE TABLE patients (id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT, email TEXT, session_value REAL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE sessions (id TEXT PRIMARY KEY, patient_id TEXT, start_time DATETIME, status TEXT DEFAULT 'scheduled', payment_status TEXT DEFAULT 'pending', FOREIGN KEY(patient_id) REFERENCES patients(id));
      CREATE TABLE config (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE medical_records (id TEXT PRIMARY KEY, patient_id TEXT, content TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    `);
  } else if (version === 'v3-lembretes-como-sessoes') {
    // Versão intermediária: cobrança já existia, mas os lembretes eram sessões com type = 'billing'.
    runLikeOldApp(db, fs.readFileSync(path.join(FIXTURES, 'v2-abr2026.sql'), 'utf8'));
    for (const st of [
      'ALTER TABLE patients ADD COLUMN payer_name TEXT',
      "ALTER TABLE patients ADD COLUMN billing_cycle TEXT DEFAULT 'per_session'",
      'ALTER TABLE patients ADD COLUMN billing_day INTEGER',
      "ALTER TABLE sessions ADD COLUMN type TEXT DEFAULT 'session'",
    ]) db.exec(st);
  } else {
    throw new Error(`Versão desconhecida: ${version}`);
  }
  return db;
}

export const columnsOf = (db, table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
export const tables = (db) =>
  db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);

/** Insere só as colunas que existem nesta versão do banco. */
function insert(db, table, row) {
  const have = new Set(columnsOf(db, table));
  const cols = Object.keys(row).filter((c) => have.has(c));
  db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(cols.map((c) => row[c]));
}

const iso = (y, m, d, h = 12) => new Date(Date.UTC(y, m - 1, d, h, 0, 0)).toISOString();

/** Data fixa usada como "agora" nos testes (02/12/2026 13:00 no Brasil). */
export const NOW = new Date('2026-12-02T16:00:00.000Z');

const LONG_NOTE = 'Paciente relata melhora do sono.\nSegue com ansiedade em situações sociais; combinamos registro diário.\n' + 'Observação longa. '.repeat(400);

/**
 * Dados realistas, com casos difíceis: acentos, aspas, emoji, quebras de linha,
 * nulos, excluídos, inativos, valores quebrados, séries recorrentes e cobrança.
 */
export function seed(db) {
  const has = (t) => tables(db).includes(t);
  const patients = [
    { id: 'p-ana', name: 'Ana Júlia D\'Ávila', phone: '(11) 98888-0001', email: 'ana@example.com', session_value: 180.5, status: 'active', cpf: '123.456.789-00', birth_date: '1990-05-17', address: 'Rua das Flores, 12 — apto "B"', anamnesis: 'Queixa principal: insônia 😴\nHistórico familiar de ansiedade.', billing_cycle: 'per_session', created_at: '2026-04-15 10:00:00' },
    { id: 'p-bruno', name: 'Bruno Mensalista', phone: null, email: null, session_value: 200, status: 'active', payer_name: 'Mãe — Carla', billing_cycle: 'monthly', billing_day: 10, created_at: '2026-05-02 09:30:00' },
    { id: 'p-caio', name: 'Caio (inativo)', phone: '11 3333-3333', email: '', session_value: 0, status: 'inactive', created_at: '2026-04-20 14:00:00' },
    { id: 'p-dora', name: 'Dora Excluída', session_value: 150, status: 'active', deleted_at: '2026-06-01 08:00:00', created_at: '2026-04-21 14:00:00' },
    { id: 'p-eva', name: 'Eva Mensal Dia 31', session_value: 120.75, status: 'active', billing_cycle: 'monthly', billing_day: 31, created_at: '2026-05-10 11:00:00' },
  ];
  for (const p of patients) insert(db, 'patients', p);

  const sessions = [
    { id: 's1', patient_id: 'p-ana', start_time: iso(2026, 4, 20), end_time: iso(2026, 4, 20, 13), status: 'completed', payment_status: 'paid', payment_value: 180.5, payment_method: 'pix', notes: LONG_NOTE, confirmed: 1 },
    { id: 's2', patient_id: 'p-ana', start_time: iso(2026, 4, 27), status: 'missed', payment_status: 'pending', payment_value: 180.5, notes: null, confirmed: 0 },
    { id: 's3', patient_id: 'p-ana', start_time: iso(2026, 5, 4), status: 'cancelled', payment_status: 'pending', payment_value: 180.5, notes: 'Desmarcou: "viagem"' },
    { id: 's4', patient_id: 'p-ana', start_time: iso(2026, 5, 11), status: 'scheduled', payment_status: 'pending', payment_value: 180.5, deleted_at: '2026-05-10 10:00:00' },
    // Série semanal com anotações clínicas diferentes em cada sessão.
    { id: 'r1', patient_id: 'p-bruno', start_time: iso(2026, 11, 4), status: 'completed', payment_status: 'pending', payment_value: 200, recurring_id: 'serie-bruno', recurrence_period: 'weekly', notes: 'Sessão 1: sigilo — conteúdo clínico.', type: 'session' },
    { id: 'r2', patient_id: 'p-bruno', start_time: iso(2026, 11, 11), status: 'completed', payment_status: 'pending', payment_value: 200, recurring_id: 'serie-bruno', recurrence_period: 'weekly', notes: 'Sessão 2: relato sobre a escola.', type: 'session' },
    { id: 'r3', patient_id: 'p-bruno', start_time: iso(2026, 11, 18), status: 'scheduled', payment_status: 'pending', payment_value: 220, recurring_id: 'serie-bruno', recurrence_period: 'weekly', notes: null, type: 'session' },
    // Série encerrada pela pessoa (recorrência removida) — não pode voltar.
    { id: 'e1', patient_id: 'p-eva', start_time: iso(2026, 10, 1), status: 'completed', payment_status: 'paid', payment_value: 120.75, recurring_id: 'serie-eva', recurrence_period: null, type: 'session' },
    { id: 'e2', patient_id: 'p-eva', start_time: iso(2026, 10, 15), status: 'scheduled', payment_status: 'pending', payment_value: 120.75, recurring_id: 'serie-eva', recurrence_period: null, deleted_at: '2026-10-10 10:00:00', type: 'session' },
  ];
  for (const s of sessions) insert(db, 'sessions', s);

  insert(db, 'medical_records', { id: 'm1', patient_id: 'p-ana', content: 'Evolução: ✔️ boa adesão.\nPróximo passo: técnica de respiração.', created_at: '2026-04-20 13:05:00' });
  insert(db, 'medical_records', { id: 'm2', patient_id: 'p-ana', content: LONG_NOTE, created_at: '2026-04-27 13:05:00', deleted_at: '2026-04-28 09:00:00' });

  if (has('documents')) {
    insert(db, 'documents', { id: 'd1', patient_id: 'p-ana', name: 'laudo (2).pdf', path: 'C:\\Users\\x\\AppData\\Roaming\\psychdash\\patient_documents\\p-ana\\laudo (2).pdf', category: 'timeline', created_at: '2026-04-22 10:00:00' });
    insert(db, 'documents', { id: 'd2', patient_id: 'p-caio', name: 'contrato.docx', path: 'C:\\docs\\contrato.docx', created_at: '2026-04-23 10:00:00' });
  }

  const config = [
    ['app_password', 'f465730fe121691c9e1bb3d3f4c3f1d2a6c0e9a5c0f1b2d3e4f5a6b7c8d9e0f1'],
    ['notifications_enabled', 'true'],
    ['notification_lead_time', '10'],
    ['notification_sound', 'digital'],
    ['theme', 'dark'],
  ];
  for (const [key, value] of config) insert(db, 'config', { key, value });

  if (has('billing_reminders')) {
    const reminders = [
      { id: 'b-pago', patient_id: 'p-bruno', due_date: iso(2026, 10, 10, 12), amount: 800, status: 'paid', payment_method: 'pix', notes: 'Acerto Mensal - 4 sessão(ões)', paid_at: '2026-10-11 10:00:00' },
      { id: 'b-atrasado', patient_id: 'p-bruno', due_date: iso(2026, 11, 10, 12), amount: 620, status: 'pending', notes: 'Acerto Mensal - 3 sessão(ões)' },
      { id: 'b-auto-futuro', patient_id: 'p-bruno', due_date: iso(2027, 1, 10, 12), amount: 0, status: 'pending', notes: 'Acerto Mensal - 0 sessão(ões)' },
      { id: 'b-avulso-futuro', patient_id: 'p-ana', due_date: iso(2026, 12, 20, 12), amount: 361, status: 'pending', notes: 'Acerto Avulso - pacote de 2 sessões' },
      { id: 'b-avulso-mensal', patient_id: 'p-eva', due_date: iso(2027, 2, 5, 12), amount: 99.9, status: 'pending', notes: 'Combinado: material de apoio' },
    ];
    for (const r of reminders) insert(db, 'billing_reminders', r);
  }

  if (has('custom_holidays')) {
    insert(db, 'custom_holidays', { id: 'h1', date: '2026-01-25', name: 'Aniversário de São Paulo', type: 'municipal' });
  }

  if (columnsOf(db, 'sessions').includes('type') && !has('billing_reminders')) {
    // Lembretes antigos guardados como sessões.
    insert(db, 'sessions', { id: 'old-b1', patient_id: 'p-bruno', start_time: iso(2026, 6, 10), status: 'scheduled', payment_status: 'paid', payment_value: 800, notes: 'Acerto Mensal - 4 sessão(ões)', type: 'billing' });
    insert(db, 'sessions', { id: 'old-b2', patient_id: 'p-bruno', start_time: iso(2026, 7, 10), status: 'scheduled', payment_status: 'pending', payment_value: 600, notes: 'Acerto Mensal - 3 sessão(ões)', type: 'billing' });
    insert(db, 'sessions', { id: 'old-b3', patient_id: 'p-ana', start_time: iso(2026, 7, 15), status: 'scheduled', payment_status: 'pending', payment_value: 50, notes: 'excluído', type: 'billing', deleted_at: '2026-07-01 10:00:00' });
  }
}

/** Fotografia de todas as linhas de todas as tabelas (por id/chave, ordenadas). */
export function snapshot(db) {
  const out = {};
  for (const t of tables(db)) {
    const key = columnsOf(db, t).includes('id') ? 'id' : 'key';
    out[t] = db.prepare(`SELECT * FROM ${t} ORDER BY ${key}`).all();
  }
  return out;
}

/**
 * Confere que cada linha de `before` existe em `after` com os MESMOS valores
 * nas colunas que já existiam (colunas novas podem ter sido acrescentadas).
 */
export function expectPreserved(expect, before, after, { skip = () => false } = {}) {
  for (const [table, rows] of Object.entries(before)) {
    const key = rows[0] && 'id' in rows[0] ? 'id' : 'key';
    const byKey = new Map((after[table] || []).map((r) => [r[key], r]));
    for (const row of rows) {
      if (skip(table, row)) continue;
      const now = byKey.get(row[key]);
      expect(now, `${table}/${row[key]} sumiu`).toBeDefined();
      for (const [col, value] of Object.entries(row)) {
        expect(now[col], `${table}/${row[key]}.${col} mudou`).toStrictEqual(value);
      }
    }
  }
}
