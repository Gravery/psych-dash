// Cópia automática diária (electron/backup.cjs): a cópia precisa ser completa,
// conferida e atômica, e a rotação nunca pode apagar o que não é dela.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Database, schema, tmpDir, seed, snapshot, expectPreserved } from './helpers.mjs';

const require = createRequire(import.meta.url);
const backup = require('../backup.cjs');

/** Banco do app (versão atual), com dados e no modo WAL como o app usa. */
function appDb(dir) {
  const db = new Database(path.join(dir, 'psychology_dashboard.sqlite3'));
  db.pragma('journal_mode = WAL');
  schema.migrate(db, { log: () => {} });
  seed(db);
  return db;
}

/** Cria um arquivo de cópia falso com a data no nome. */
function fakeCopy(dir, date, prefix = backup.PREFIX) {
  const p = path.join(dir, backup.fileNameFor(date, prefix));
  fs.writeFileSync(p, 'x');
  return path.basename(p);
}

const at = (y, m, d, h = 9) => new Date(y, m - 1, d, h, 0, 0);

describe('createBackup', () => {
  let dir, db;
  beforeEach(() => {
    dir = tmpDir();
    db = appDb(dir);
  });

  it('grava uma cópia completa, que abre e tem os mesmos dados', async () => {
    const before = snapshot(db);
    const out = path.join(dir, 'copias');
    const created = await backup.createBackup(db, out, { Database, now: at(2026, 12, 6, 14) });

    expect(created.name).toBe('psychdash_auto_2026-12-06_14-00-00.sqlite3');
    expect(fs.existsSync(created.path)).toBe(true);
    const copy = new Database(created.path, { readonly: true });
    expectPreserved(expect, before, snapshot(copy));
    expect(copy.pragma('integrity_check', { simple: true })).toBe('ok');
    copy.close();
  });

  it('a cópia é um arquivo único: nada de -wal/-shm/.partial sobrando na pasta', async () => {
    const out = path.join(dir, 'nuvem');
    const created = await backup.createBackup(db, out, { Database });
    expect(fs.readdirSync(out)).toEqual([created.name]);
    const copy = new Database(created.path, { readonly: true });
    expect(copy.pragma('journal_mode', { simple: true })).toBe('delete');
    copy.close();
    expect(fs.readdirSync(out)).toEqual([created.name]);
  });

  it('inclui o que ainda está só no WAL', async () => {
    db.pragma('wal_autocheckpoint = 0');
    db.prepare("INSERT INTO patients (id, name) VALUES ('p-wal', 'Registrado agora')").run();
    const created = await backup.createBackup(db, dir, { Database });
    const copy = new Database(created.path, { readonly: true });
    expect(copy.prepare("SELECT name FROM patients WHERE id = 'p-wal'").get()?.name).toBe('Registrado agora');
    copy.close();
  });

  it('não deixa arquivo pela metade quando falha', async () => {
    const broken = { backup: async (p) => { fs.writeFileSync(p, 'lixo'); throw new Error('disco cheio'); } };
    await expect(backup.createBackup(broken, dir, { Database })).rejects.toThrow('disco cheio');
    expect(fs.readdirSync(dir).filter((n) => n.includes('psychdash_auto_'))).toEqual([]);
  });

  it('recusa e apaga uma cópia que não passa na conferência', async () => {
    const corrupt = { backup: async (p) => fs.writeFileSync(p, 'não é um banco') };
    await expect(backup.createBackup(corrupt, dir, { Database })).rejects.toThrow(/conferência/);
    expect(fs.readdirSync(dir).filter((n) => n.includes('psychdash_auto_'))).toEqual([]);
  });

  it('duas cópias no mesmo segundo não se sobrescrevem', async () => {
    const now = at(2026, 12, 6, 10);
    const a = await backup.createBackup(db, dir, { Database, now });
    const b = await backup.createBackup(db, dir, { Database, now });
    expect(a.name).not.toBe(b.name);
    expect(backup.listBackups(dir).map((c) => c.name)).toEqual(expect.arrayContaining([a.name, b.name]));
  });
});

describe('isDue', () => {
  it('uma cópia por dia, no horário local', () => {
    expect(backup.isDue(null, at(2026, 12, 6))).toBe(true);
    expect(backup.isDue('data inválida', at(2026, 12, 6))).toBe(true);
    expect(backup.isDue(at(2026, 12, 6, 8).toISOString(), at(2026, 12, 6, 23))).toBe(false);
    expect(backup.isDue(at(2026, 12, 5, 23).toISOString(), at(2026, 12, 6, 0))).toBe(true);
  });
});

describe('pruneBackups', () => {
  let dir;
  beforeEach(() => { dir = tmpDir(); });

  it('guarda a mais nova de cada dia, semana e mês e apaga o resto', () => {
    // 120 dias de cópias, duas por dia.
    const start = at(2026, 8, 9);
    for (let i = 0; i < 120; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      fakeCopy(dir, new Date(d.setHours(8)));
      fakeCopy(dir, new Date(d.setHours(18)));
    }
    backup.pruneBackups(dir);
    const kept = backup.listBackups(dir);

    // Nenhum dia com duas cópias; todas as que ficaram são das 18h (a mais nova do dia).
    expect(kept.every((c) => c.date.getHours() === 18)).toBe(true);
    // Os 7 dias mais recentes ficam inteiros.
    const newest = kept[0].date;
    for (let i = 0; i < 7; i++) {
      const d = new Date(newest); d.setDate(newest.getDate() - i);
      expect(kept.some((c) => c.date.toDateString() === d.toDateString())).toBe(true);
    }
    // 4 meses diferentes cobertos (a janela tem dados de agosto a dezembro).
    expect(new Set(kept.map((c) => c.date.getMonth())).size).toBeGreaterThanOrEqual(4);
    // No máximo 7 + 4 + 12 arquivos.
    expect(kept.length).toBeLessThanOrEqual(23);
  });

  it('com o app parado por meses, não apaga as cópias antigas por serem antigas', () => {
    fakeCopy(dir, at(2026, 1, 10));
    fakeCopy(dir, at(2026, 3, 2));
    fakeCopy(dir, at(2026, 11, 30));
    expect(backup.pruneBackups(dir)).toEqual([]);
    expect(backup.listBackups(dir)).toHaveLength(3);
  });

  it('nunca apaga arquivos que não são cópias automáticas', () => {
    for (let i = 1; i <= 30; i++) fakeCopy(dir, at(2026, 11, i));
    const foreign = ['pre_migracao_v5_2026.sqlite3', 'meu_backup.sqlite3', 'psychdash_auto_anotacoes.txt', 'Prontuario.pdf'];
    foreign.forEach((n) => fs.writeFileSync(path.join(dir, n), 'x'));
    const safety = fakeCopy(dir, at(2026, 10, 1), backup.SAFETY_PREFIX);

    backup.pruneBackups(dir, { daily: 1, weekly: 0, monthly: 0 });

    const left = fs.readdirSync(dir);
    foreign.forEach((n) => expect(left).toContain(n));
    expect(left).toContain(safety); // cópia "antes de restaurar" fica fora da rotação
    expect(left.filter((n) => n.startsWith(backup.PREFIX) && n.endsWith('.sqlite3'))).toHaveLength(1);
  });

  it('também gira as cópias da rotina antiga', () => {
    for (let i = 0; i < 9; i++) {
      const p = path.join(dir, `${backup.LEGACY_PREFIX}2026-11-0${i + 1}T10-00-00-000Z.sqlite3`);
      fs.writeFileSync(p, 'x');
      const t = at(2026, 11, i + 1); fs.utimesSync(p, t, t);
    }
    backup.pruneBackups(dir, { daily: 3, weekly: 0, monthly: 0 });
    expect(backup.listBackups(dir)).toHaveLength(3);
  });
});

describe('cleanPartials e checkWritable', () => {
  it('remove só restos de cópia interrompida com mais de um dia', () => {
    const dir = tmpDir();
    const old = path.join(dir, 'psychdash_auto_2026-12-01_10-00-00.sqlite3.partial');
    const fresh = path.join(dir, 'psychdash_auto_2026-12-06_10-00-00.sqlite3.partial');
    fs.writeFileSync(old, 'x'); fs.writeFileSync(fresh, 'x');
    const t = new Date(Date.now() - 3 * 86400000); fs.utimesSync(old, t, t);
    backup.cleanPartials(dir);
    expect(fs.existsSync(old)).toBe(false);
    expect(fs.existsSync(fresh)).toBe(true);
  });

  it('pasta gravável cria a pasta; arquivo no lugar da pasta é recusado', () => {
    const dir = tmpDir();
    expect(backup.checkWritable(path.join(dir, 'nova', 'pasta')).ok).toBe(true);
    const file = path.join(dir, 'arquivo');
    fs.writeFileSync(file, 'x');
    expect(backup.checkWritable(file).ok).toBe(false);
  });
});

describe('restaurar uma cópia', () => {
  it('a cópia passa na mesma conferência da importação', async () => {
    const dir = tmpDir();
    const db = appDb(dir);
    const created = await backup.createBackup(db, dir, { Database });
    expect(schema.validateDatabaseFile(Database, created.path)).toEqual({ ok: true, version: schema.SCHEMA_VERSION });
  });
});
