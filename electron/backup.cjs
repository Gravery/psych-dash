// Cópias de segurança automáticas do banco.
//
// - Uma cópia por dia (a primeira vez que o app está aberto no dia).
// - A cópia é feita pela API de backup do SQLite (consistente mesmo com o app em uso,
//   inclui o que ainda está no WAL), gravada como ".partial", conferida e só então
//   renomeada. Uma pasta sincronizada (OneDrive, Google Drive) nunca recebe cópia pela metade.
// - Rotação: a mais recente de cada um dos últimos 7 dias, 4 semanas e 12 meses
//   que tiverem cópia. Arquivos que não foram criados por esta rotina nunca são apagados.
//
// Sem dependência do Electron, para poder ser testado (electron/tests/backup.test.mjs).

const fs = require('fs');
const path = require('path');
const { validateDatabaseFile } = require('./schema.cjs');

const PREFIX = 'psychdash_auto_';
/** Nome usado pela rotina antiga (uma cópia a cada abertura, últimas 5). */
const LEGACY_PREFIX = 'psychology_dashboard_backup_';
/** Banco em uso copiado antes de restaurar/importar outro. Fica fora da rotação. */
const SAFETY_PREFIX = 'psychdash_antes_de_restaurar_';
const EXT = '.sqlite3';
const PARTIAL = '.partial';
const DEFAULT_POLICY = { daily: 7, weekly: 4, monthly: 12 };

const pad = (n) => String(n).padStart(2, '0');

/** Data local no formato AAAA-MM-DD. */
const localDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Ano e número da semana ISO (segunda a domingo), para agrupar as cópias semanais. */
function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return `${t.getUTCFullYear()}-W${pad(Math.ceil(((t - yearStart) / 86400000 + 1) / 7))}`;
}

const monthKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;

/** psychdash_auto_2026-12-06_14-30-05.sqlite3 (horário local, ordena por nome). */
function fileNameFor(date, prefix = PREFIX) {
  return `${prefix}${localDay(date)}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}${EXT}`;
}

/** Data de criação lida do nome (cópias novas) ou da data do arquivo (rotina antiga). */
function backupDate(name, filePath) {
  const m = name.match(/^psychdash_(?:auto|antes_de_restaurar)_(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})(?:-\d+)?\.sqlite3$/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  try {
    return fs.statSync(filePath).mtime;
  } catch {
    return null;
  }
}

const isOwnBackup = (name) =>
  (name.startsWith(PREFIX) || name.startsWith(LEGACY_PREFIX) || name.startsWith(SAFETY_PREFIX)) && name.endsWith(EXT);

/** Cópias feitas por esta rotina numa pasta, da mais nova para a mais antiga. */
function listBackups(dir) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter(isOwnBackup)
    .map((name) => {
      const filePath = path.join(dir, name);
      let size = 0;
      try { size = fs.statSync(filePath).size; } catch { /* sumiu entre a listagem e o stat */ }
      const kind = name.startsWith(SAFETY_PREFIX) ? 'safety' : 'auto';
      return { name, path: filePath, date: backupDate(name, filePath), size, kind };
    })
    .filter((b) => b.date)
    .sort((a, b) => b.date - a.date || (a.name < b.name ? 1 : -1));
}

/** Precisa de cópia hoje? (nenhuma ainda, ou a última foi em outro dia) */
function isDue(lastAt, now = new Date()) {
  if (!lastAt) return true;
  const last = new Date(lastAt);
  if (Number.isNaN(last.getTime())) return true;
  return localDay(last) !== localDay(now);
}

/**
 * Grava uma cópia conferida do banco em `dir`.
 * @param {import('better-sqlite3').Database} db
 * @returns {Promise<{ name: string, path: string, date: Date, size: number }>}
 */
async function createBackup(db, dir, { Database, now = new Date() } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  let name = fileNameFor(now);
  // Duas cópias no mesmo segundo (ex.: "fazer cópia agora" duas vezes) não se sobrescrevem.
  for (let i = 2; fs.existsSync(path.join(dir, name)); i++) {
    name = fileNameFor(now).replace(EXT, `-${i}${EXT}`);
  }
  const finalPath = path.join(dir, name);
  const tmpPath = finalPath + PARTIAL;

  try {
    await db.backup(tmpPath);
    if (Database) {
      // A cópia herda o modo WAL do banco em uso; volta a ser um arquivo único,
      // senão abri-la deixaria arquivos -wal/-shm soltos na pasta (e na nuvem).
      try {
        const copy = new Database(tmpPath);
        try { copy.pragma('journal_mode = DELETE'); } finally { copy.close(); }
      } catch (err) {
        throw new Error(`A cópia gerada não passou na conferência: ${err.message}`);
      }
      const check = validateDatabaseFile(Database, tmpPath);
      if (!check.ok) throw new Error(`A cópia gerada não passou na conferência: ${check.error}`);
    }
    removeWithSidecars(tmpPath, ['-wal', '-shm', '-journal']);
    fs.renameSync(tmpPath, finalPath);
  } catch (err) {
    removeWithSidecars(tmpPath);
    throw err;
  }
  return { name, path: finalPath, date: now, size: fs.statSync(finalPath).size };
}

/**
 * Apaga as cópias que saíram da rotação. A mais nova sempre fica.
 * @returns {string[]} nomes apagados
 */
function pruneBackups(dir, policy = DEFAULT_POLICY) {
  const all = listBackups(dir).filter((b) => b.kind === 'auto');
  const keep = new Set();
  if (all[0]) keep.add(all[0].path);

  const keepNewestPer = (keyOf, limit) => {
    const seen = new Set();
    for (const b of all) {
      const key = keyOf(b.date);
      if (seen.has(key)) continue;
      if (seen.size >= limit) break;
      seen.add(key);
      keep.add(b.path);
    }
  };
  keepNewestPer(localDay, policy.daily);
  keepNewestPer(isoWeek, policy.weekly);
  keepNewestPer(monthKey, policy.monthly);

  const removed = [];
  for (const b of all) {
    if (keep.has(b.path)) continue;
    try {
      fs.unlinkSync(b.path);
      removed.push(b.name);
    } catch { /* em uso pela sincronização da nuvem: tenta na próxima */ }
  }
  return removed;
}

/** Apaga um arquivo do SQLite e os auxiliares que ele possa ter deixado. */
function removeWithSidecars(filePath, suffixes = ['', '-wal', '-shm', '-journal']) {
  for (const suffix of suffixes) {
    try { fs.unlinkSync(filePath + suffix); } catch { /* não existe */ }
  }
}

/** Restos de cópias interrompidas (app fechado no meio), com mais de um dia. */
function cleanPartials(dir, now = new Date()) {
  let names;
  try { names = fs.readdirSync(dir); } catch { return; }
  for (const name of names) {
    if (!(name.startsWith(PREFIX) && name.includes(EXT + PARTIAL))) continue;
    const p = path.join(dir, name);
    try {
      if (now - fs.statSync(p).mtime > 86400000) fs.unlinkSync(p);
    } catch { /* ignora */ }
  }
}

/** A pasta existe e aceita gravação? */
function checkWritable(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.psychdash_teste_${process.pid}_${Date.now()}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.code === 'EACCES' || err.code === 'EPERM' ? 'Sem permissão para gravar nesta pasta.' : 'Pasta indisponível.' };
  }
}

module.exports = {
  PREFIX,
  LEGACY_PREFIX,
  SAFETY_PREFIX,
  DEFAULT_POLICY,
  fileNameFor,
  listBackups,
  isDue,
  createBackup,
  pruneBackups,
  cleanPartials,
  checkWritable,
  isOwnBackup,
};
