// Garante que atualizar o app nunca compromete os dados de quem já usa.
// Roda no Node do Electron (o better-sqlite3 é compilado para ele): npm run test:db
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  Database, schema, sync, HISTORICAL, ALL_VERSIONS, NOW,
  tmpDir, createVersionDb, seed, snapshot, expectPreserved, columnsOf, tables,
} from './helpers.mjs';

const quiet = { log: () => {} };
const isLegacyBilling = (table, row) => table === 'sessions' && row.type === 'billing';

/** Simula a abertura do app: migração + rotinas automáticas. */
function startApp(db, opts = {}) {
  const result = schema.migrate(db, { ...quiet, ...opts });
  sync.syncRecurringSessions(db, { now: NOW });
  sync.syncBillingReminders(db, { now: NOW });
  return result;
}

function freshSchema() {
  const db = new Database(':memory:');
  schema.migrate(db, quiet);
  const cols = Object.fromEntries(tables(db).map((t) => [t, columnsOf(db, t).sort()]));
  db.close();
  return cols;
}

describe('migração de cada versão antiga para a atual', () => {
  for (const version of ALL_VERSIONS) {
    describe(version, () => {
      it('preserva todas as linhas e todos os valores existentes', () => {
        const db = createVersionDb(version);
        seed(db);
        const before = snapshot(db);

        const r = schema.migrate(db, quiet);

        expect(r.changed).toBe(true);
        expect(schema.getSchemaVersion(db)).toBe(schema.SCHEMA_VERSION);
        expectPreserved(expect, before, snapshot(db), { skip: isLegacyBilling });
      });

      it('mantém a contagem de linhas de cada tabela', () => {
        const db = createVersionDb(version);
        seed(db);
        const before = snapshot(db);
        schema.migrate(db, quiet);
        const after = snapshot(db);
        for (const [t, rows] of Object.entries(before)) {
          const expected = t === 'sessions' ? rows.filter((r) => r.type !== 'billing').length : rows.length;
          expect(after[t].length, `tabela ${t}`).toBe(expected);
        }
      });

      it('chega exatamente na mesma estrutura de uma instalação nova', () => {
        const db = createVersionDb(version);
        seed(db);
        schema.migrate(db, quiet);
        const fresh = freshSchema();
        for (const [t, cols] of Object.entries(fresh)) {
          expect(columnsOf(db, t).sort(), `colunas de ${t}`).toEqual(cols);
        }
      });

      it('deixa o banco íntegro (integrity_check e chaves estrangeiras)', () => {
        const db = createVersionDb(version);
        seed(db);
        const fkBefore = db.pragma('foreign_key_check').length;
        schema.migrate(db, quiet);
        expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
        expect(db.pragma('foreign_key_check').length).toBe(fkBefore);
      });

      it('preenche colunas novas com os padrões esperados', () => {
        const db = createVersionDb(version);
        seed(db);
        schema.migrate(db, quiet);
        const caio = db.prepare("SELECT status, billing_cycle FROM patients WHERE id = 'p-caio'").get();
        expect(caio.billing_cycle === 'per_session' || caio.billing_cycle === null).toBe(true);
        const s = db.prepare("SELECT type, recurrence_period FROM sessions WHERE id = 's1'").get();
        expect(s.type === 'session' || s.type === null).toBe(true);
        for (const d of db.prepare('SELECT category FROM documents').all()) expect(d.category).toBeTruthy();
      });

      it('rodar a migração de novo não muda nada (idempotente)', () => {
        const db = createVersionDb(version);
        seed(db);
        schema.migrate(db, quiet);
        const once = snapshot(db);
        const again = schema.migrate(db, quiet);
        expect(again.changed).toBe(false);
        expect(snapshot(db)).toStrictEqual(once);
      });

      it('as consultas usadas pelas telas funcionam no banco migrado', () => {
        const db = createVersionDb(version);
        seed(db);
        schema.migrate(db, quiet);
        const range = ['2026-01-01T00:00:00.000Z', '2027-12-31T23:59:59.000Z'];
        const queries = [
          ["SELECT COUNT(*) as count FROM patients WHERE status = 'active' AND deleted_at IS NULL", []],
          ["SELECT s.*, p.name as patient_name FROM sessions s JOIN patients p ON s.patient_id = p.id WHERE s.start_time BETWEEN ? AND ? AND s.deleted_at IS NULL AND (s.type IS NULL OR s.type = 'session') ORDER BY s.start_time ASC", range],
          ["SELECT SUM(s.payment_value) as total FROM sessions s JOIN patients p ON s.patient_id = p.id WHERE s.payment_status = 'paid' AND s.start_time BETWEEN ? AND ? AND s.deleted_at IS NULL AND (s.type IS NULL OR s.type = 'session') AND s.status != 'cancelled' AND (p.billing_cycle IS NULL OR p.billing_cycle != 'monthly')", range],
          ["SELECT b.*, p.name as patient_name FROM billing_reminders b JOIN patients p ON b.patient_id = p.id WHERE b.due_date BETWEEN ? AND ? AND b.deleted_at IS NULL", range],
          ['SELECT * FROM medical_records WHERE patient_id = ? AND deleted_at IS NULL ORDER BY created_at DESC', ['p-ana']],
          ["SELECT * FROM documents WHERE patient_id = ? AND deleted_at IS NULL AND category = 'timeline'", ['p-ana']],
          ['SELECT date, name, type FROM custom_holidays WHERE date LIKE ?', ['2026-%']],
          ["SELECT value FROM config WHERE key = 'app_password'", []],
          ['SELECT id, name, payer_name, billing_cycle, billing_day, anamnesis FROM patients WHERE deleted_at IS NULL ORDER BY name', []],
        ];
        for (const [sql, bind] of queries) expect(() => db.prepare(sql).all(bind), sql).not.toThrow();
      });
    });
  }
});

describe('conteúdo clínico e sigiloso', () => {
  it('prontuários, anamnese, anotações e senha ficam idênticos byte a byte', () => {
    for (const version of ALL_VERSIONS) {
      const db = createVersionDb(version);
      seed(db);
      const pick = () => ({
        records: db.prepare('SELECT * FROM medical_records ORDER BY id').all(),
        notes: columnsOf(db, 'sessions').includes('notes')
          ? db.prepare('SELECT id, notes FROM sessions ORDER BY id').all().filter((r) => !r.id.startsWith('old-'))
          : [],
        password: db.prepare("SELECT value FROM config WHERE key = 'app_password'").get(),
        anamnesis: columnsOf(db, 'patients').includes('anamnesis') ? db.prepare('SELECT id, anamnesis FROM patients ORDER BY id').all() : null,
      });
      const before = pick();
      startApp(db);
      const after = pick();
      expect(after.records.map((r) => Object.fromEntries(Object.keys(before.records[0]).map((k) => [k, r[k]]))), version).toStrictEqual(before.records);
      expect(after.password, version).toStrictEqual(before.password);
      if (before.anamnesis) expect(after.anamnesis, version).toStrictEqual(before.anamnesis);
      const notesAfter = new Map(after.notes.map((n) => [n.id, n.notes]));
      for (const n of before.notes) expect(notesAfter.get(n.id), `${version} sessão ${n.id}`).toStrictEqual(n.notes);
    }
  });
});

describe('lembretes antigos guardados como sessões', () => {
  it('são movidos para billing_reminders com valor e situação corretos', () => {
    const db = createVersionDb('v3-lembretes-como-sessoes');
    seed(db);
    const r = schema.migrate(db, quiet);
    expect(r.movedBillings).toBe(2);
    expect(db.prepare("SELECT COUNT(*) as n FROM sessions WHERE type = 'billing'").get().n).toBe(0);
    const moved = db.prepare("SELECT patient_id, due_date, amount, status, notes FROM billing_reminders WHERE patient_id = 'p-bruno' ORDER BY due_date").all();
    expect(moved).toStrictEqual([
      { patient_id: 'p-bruno', due_date: '2026-06-10T12:00:00.000Z', amount: 800, status: 'paid', notes: 'Acerto Mensal - 4 sessão(ões)' },
      { patient_id: 'p-bruno', due_date: '2026-07-10T12:00:00.000Z', amount: 600, status: 'pending', notes: 'Acerto Mensal - 3 sessão(ões)' },
    ]);
  });

  it('não duplica um lembrete que já existe na tabela nova', () => {
    const db = createVersionDb('v3-lembretes-como-sessoes');
    seed(db);
    db.exec(schema.CREATE_TABLES.replace(/source TEXT DEFAULT 'manual',/, ''));
    db.prepare("INSERT INTO billing_reminders (id, patient_id, due_date, amount, status) VALUES ('ja', 'p-bruno', '2026-06-10T12:00:00.000Z', 800, 'paid')").run();
    schema.migrate(db, quiet);
    expect(db.prepare("SELECT COUNT(*) as n FROM billing_reminders WHERE due_date = '2026-06-10T12:00:00.000Z'").get().n).toBe(1);
  });
});

describe('segurança da migração', () => {
  it('é atômica: se falhar no meio, o banco volta exatamente como estava', () => {
    const db = createVersionDb('v3-lembretes-como-sessoes');
    seed(db);
    const before = snapshot(db);
    const colsBefore = Object.fromEntries(tables(db).map((t) => [t, columnsOf(db, t)]));
    let calls = 0;
    const boom = () => { if (++calls === 2) throw new Error('falha simulada (disco cheio)'); return `id-${calls}`; };

    expect(() => schema.migrate(db, { ...quiet, newId: boom })).toThrow('falha simulada');

    expect(schema.getSchemaVersion(db)).toBe(0);
    expect(snapshot(db)).toStrictEqual(before);
    expect(Object.fromEntries(tables(db).map((t) => [t, columnsOf(db, t)]))).toStrictEqual(colsBefore);
  });

  it('grava uma cópia completa do banco ANTES de migrar', () => {
    const dir = tmpDir();
    const file = path.join(dir, 'app.sqlite3');
    const db = createVersionDb('v1-abr2026', file);
    seed(db);
    const before = snapshot(db);
    const backupPath = path.join(dir, 'pre.sqlite3');

    const r = schema.migrate(db, { ...quiet, backupPath });

    expect(r.backup).toBe(backupPath);
    const copy = new Database(backupPath, { readonly: true });
    expect(schema.getSchemaVersion(copy)).toBe(0);
    expect(snapshot(copy)).toStrictEqual(before);
    copy.close();
    db.close();
  });

  it('não grava cópia numa instalação nova nem quando já está atualizado', () => {
    const dir = tmpDir();
    const db = new Database(path.join(dir, 'novo.sqlite3'));
    const r1 = schema.migrate(db, { ...quiet, backupPath: path.join(dir, 'b1.sqlite3') });
    expect(r1.backup).toBeNull();
    expect(fs.existsSync(path.join(dir, 'b1.sqlite3'))).toBe(false);
    seed(db);
    const r2 = schema.migrate(db, { ...quiet, backupPath: path.join(dir, 'b2.sqlite3') });
    expect(r2.changed).toBe(false);
    expect(fs.existsSync(path.join(dir, 'b2.sqlite3'))).toBe(false);
    db.close();
  });

  it('não altera um banco de versão mais nova (voltar para um instalador antigo)', () => {
    const db = new Database(':memory:');
    schema.migrate(db, quiet);
    seed(db);
    db.exec('ALTER TABLE patients ADD COLUMN coluna_do_futuro TEXT');
    db.pragma('user_version = 99');
    const before = snapshot(db);
    const r = schema.migrate(db, quiet);
    expect(r).toMatchObject({ changed: false, newer: true });
    expect(schema.getSchemaVersion(db)).toBe(99);
    expect(snapshot(db)).toStrictEqual(before);
  });

  it('funciona com o banco em modo WAL, como no app', () => {
    const dir = tmpDir();
    const file = path.join(dir, 'wal.sqlite3');
    const db = createVersionDb('v4-mai2026', file);
    db.pragma('journal_mode = WAL');
    seed(db);
    const before = snapshot(db);
    startApp(db, { backupPath: path.join(dir, 'pre.sqlite3') });
    db.close();
    const reopened = new Database(file);
    expect(schema.getSchemaVersion(reopened)).toBe(schema.SCHEMA_VERSION);
    expectPreserved(expect, { patients: before.patients, medical_records: before.medical_records }, snapshot(reopened));
    reopened.close();
  });

  it('atualização em cadeia (v1 → v2 → … → atual) dá o mesmo resultado que direto', () => {
    // Simula quem foi atualizando versão a versão: cada versão antiga roda seus ALTER sobre o banco anterior.
    const chained = createVersionDb('v1-abr2026');
    seed(chained);
    for (const v of HISTORICAL.slice(1)) {
      const sql = fs.readFileSync(new URL(`./fixtures/${v}.sql`, import.meta.url), 'utf8');
      for (const st of sql.split(';').map((s) => s.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean)) {
        try { chained.exec(st); } catch { /* coluna já existe, como no app antigo */ }
      }
    }
    schema.migrate(chained, quiet);

    const direct = createVersionDb('v1-abr2026');
    seed(direct);
    schema.migrate(direct, quiet);

    for (const t of tables(direct)) expect(columnsOf(chained, t).sort(), t).toEqual(columnsOf(direct, t).sort());
    expect(snapshot(chained).patients).toStrictEqual(snapshot(direct).patients);
    expect(snapshot(chained).sessions).toStrictEqual(snapshot(direct).sessions);
  });
});

describe('rotinas automáticas na abertura do app', () => {
  for (const version of HISTORICAL) {
    it(`${version}: não alteram nem apagam sessões, pacientes e prontuários existentes`, () => {
      const db = createVersionDb(version);
      seed(db);
      schema.migrate(db, quiet);
      const before = snapshot(db);
      sync.syncRecurringSessions(db, { now: NOW });
      sync.syncBillingReminders(db, { now: NOW });
      const after = snapshot(db);
      for (const t of ['patients', 'sessions', 'medical_records', 'documents', 'config', 'custom_holidays']) {
        if (before[t]) expectPreserved(expect, { [t]: before[t] }, after);
      }
    });
  }

  it('lembretes avulsos, pagos e de meses anteriores nunca são apagados', () => {
    const db = createVersionDb('v5-set2026');
    seed(db);
    startApp(db);
    sync.syncBillingReminders(db, { patientId: 'p-bruno', now: NOW });
    sync.syncBillingReminders(db, { patientId: 'p-ana', now: NOW });
    const ids = new Set(db.prepare('SELECT id FROM billing_reminders').all().map((r) => r.id));
    for (const id of ['b-pago', 'b-atrasado', 'b-avulso-futuro', 'b-avulso-mensal']) expect(ids.has(id), id).toBe(true);
    const late = db.prepare("SELECT amount, status FROM billing_reminders WHERE id = 'b-atrasado'").get();
    expect(late).toStrictEqual({ amount: 620, status: 'pending' });
  });

  it('marca como automáticos só os lembretes gerados pelo app', () => {
    const db = createVersionDb('v5-set2026');
    seed(db);
    schema.migrate(db, quiet);
    const src = Object.fromEntries(db.prepare('SELECT id, source FROM billing_reminders').all().map((r) => [r.id, r.source]));
    expect(src).toMatchObject({ 'b-pago': 'auto', 'b-atrasado': 'auto', 'b-auto-futuro': 'auto', 'b-avulso-futuro': 'manual', 'b-avulso-mensal': 'manual' });
  });

  it('gera os acertos mensais dos próximos 6 meses, sem duplicar', () => {
    const db = createVersionDb('v5-set2026');
    seed(db);
    startApp(db);
    startApp(db);
    const rows = db.prepare("SELECT substr(due_date, 1, 7) as ym, COUNT(*) as n FROM billing_reminders WHERE patient_id = 'p-bruno' AND deleted_at IS NULL AND due_date >= '2026-12' GROUP BY ym").all();
    expect(rows.map((r) => r.ym)).toEqual(['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05']);
    for (const r of rows) expect(r.n, r.ym).toBe(1);
  });

  it('respeita o dia 31 em meses curtos', () => {
    const db = createVersionDb('v5-set2026');
    seed(db);
    startApp(db);
    const feb = db.prepare("SELECT due_date FROM billing_reminders WHERE patient_id = 'p-eva' AND source = 'auto' AND due_date LIKE '2027-02%'").get();
    // p-eva já tem um lembrete manual em fevereiro: o app não cria outro por cima.
    expect(feb).toBeUndefined();
    const apr = db.prepare("SELECT due_date FROM billing_reminders WHERE patient_id = 'p-eva' AND due_date LIKE '2027-04%'").get();
    expect(new Date(apr.due_date).getDate()).toBe(30);
  });

  it('não gera cobranças para paciente excluído', () => {
    const db = createVersionDb('v5-set2026');
    seed(db);
    db.prepare("UPDATE patients SET billing_cycle = 'monthly', billing_day = 5 WHERE id = 'p-dora'").run();
    startApp(db);
    expect(db.prepare("SELECT COUNT(*) as n FROM billing_reminders WHERE patient_id = 'p-dora'").get().n).toBe(0);
  });

  it('sessões recorrentes: continuam a série sem copiar anotações clínicas', () => {
    const db = createVersionDb('v5-set2026');
    seed(db);
    startApp(db);
    const generated = db.prepare("SELECT start_time, notes, payment_value FROM sessions WHERE recurring_id = 'serie-bruno' AND id NOT IN ('r1','r2','r3') ORDER BY start_time").all();
    expect(generated.length).toBeGreaterThan(0);
    expect(generated[0].start_time).toBe('2026-11-25T12:00:00.000Z');
    for (const g of generated) {
      expect(g.notes).toBeNull();
      expect(g.payment_value).toBe(220); // valor da sessão mais recente da série
    }
    const last = new Date(generated.at(-1).start_time);
    expect(last <= new Date(2027, 0, 31, 23, 59, 59)).toBe(true);
  });

  it('sessões recorrentes: série encerrada não volta e rodar de novo não duplica', () => {
    const db = createVersionDb('v5-set2026');
    seed(db);
    startApp(db);
    const count = () => db.prepare('SELECT COUNT(*) as n FROM sessions').get().n;
    const n = count();
    startApp(db);
    startApp(db);
    expect(count()).toBe(n);
    expect(db.prepare("SELECT COUNT(*) as n FROM sessions WHERE recurring_id = 'serie-eva'").get().n).toBe(2);
  });

  it('o relógio virando o mês não apaga o acerto atrasado do mês anterior', () => {
    const db = createVersionDb('v5-set2026');
    seed(db);
    startApp(db);
    const nextMonth = new Date('2027-01-05T12:00:00.000Z');
    sync.syncBillingReminders(db, { now: nextMonth });
    sync.syncBillingReminders(db, { patientId: 'p-bruno', now: nextMonth });
    const dec = db.prepare("SELECT COUNT(*) as n FROM billing_reminders WHERE patient_id = 'p-bruno' AND due_date LIKE '2026-12%' AND deleted_at IS NULL").get().n;
    expect(dec).toBe(1);
    expect(db.prepare("SELECT id FROM billing_reminders WHERE id = 'b-atrasado'").get()).toBeDefined();
  });
});

describe('importação de backup', () => {
  const write = (dir, name, fn) => {
    const file = path.join(dir, name);
    const db = new Database(file);
    fn(db);
    db.close();
    return file;
  };

  it('aceita backups de qualquer versão antiga', () => {
    const dir = tmpDir();
    for (const v of ALL_VERSIONS) {
      const file = path.join(dir, `${v}.sqlite3`);
      const db = createVersionDb(v, file);
      seed(db);
      db.close();
      expect(schema.validateDatabaseFile(Database, file), v).toMatchObject({ ok: true });
    }
  });

  it('recusa arquivo que não é banco, banco de outro app, versão mais nova e arquivo corrompido', () => {
    const dir = tmpDir();
    const notDb = path.join(dir, 'foto.sqlite3');
    fs.writeFileSync(notDb, 'isto não é um banco de dados');
    const other = write(dir, 'outro.sqlite3', (db) => db.exec('CREATE TABLE contas (id TEXT)'));
    const newer = write(dir, 'novo.sqlite3', (db) => { schema.migrate(db, quiet); db.pragma('user_version = 99'); });
    const broken = write(dir, 'quebrado.sqlite3', (db) => { schema.migrate(db, quiet); seed(db); });
    const bytes = fs.readFileSync(broken);
    bytes.fill(0x41, 4096, 8192); // estraga uma página no meio
    fs.writeFileSync(broken, bytes);

    for (const file of [notDb, other, newer, broken, path.join(dir, 'nao-existe.sqlite3')]) {
      expect(schema.validateDatabaseFile(Database, file).ok, path.basename(file)).toBe(false);
    }
  });

  it('um backup antigo importado é migrado sem perda', () => {
    const dir = tmpDir();
    const file = path.join(dir, 'backup-antigo.sqlite3');
    const old = createVersionDb('v2-abr2026', file);
    seed(old);
    const before = snapshot(old);
    old.close();
    expect(schema.validateDatabaseFile(Database, file).ok).toBe(true);
    const db = new Database(file);
    startApp(db);
    expectPreserved(expect, { patients: before.patients, medical_records: before.medical_records, documents: before.documents, config: before.config }, snapshot(db));
    db.close();
  });
});
