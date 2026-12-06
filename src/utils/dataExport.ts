import { exportDB, execSQL, querySQL } from '../db/db';

/** Exporta todas as sessões em CSV (mesmo formato de antes). */
export const exportSessionsCSV = async (): Promise<boolean> => {
  const rows = await querySQL('SELECT * FROM sessions');
  if (!rows || rows.length === 0) return false;
  const csv =
    'ID,PatientID,StartTime,Status,Notes\n' +
    rows
      .map((r) => `${r.id},${r.patient_id},${r.start_time},${r.status},"${(r.notes || '').replace(/"/g, '""')}"`)
      .join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'relatorio_sessoes.csv';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return true;
};

/** Faz o backup do banco e registra a data, para o lembrete do "Cofre local". */
export const runBackup = async (): Promise<boolean> => {
  const res = await exportDB();
  const ok = res === undefined || res?.success !== false;
  if (ok && !(res && res.canceled)) {
    try {
      await execSQL('INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)', ['last_backup_at', new Date().toISOString()]);
      window.dispatchEvent(new Event('backup-updated'));
    } catch (e) {
      console.warn('Não foi possível registrar a data do backup:', e);
    }
  }
  return ok;
};

/**
 * Data do backup mais recente: exportado à mão ou cópia automática diária.
 * No app, conta também as cópias que existem na pasta (depois de restaurar um banco
 * antigo, a data guardada nele fica para trás, mas as cópias continuam lá).
 */
export const getLastBackup = async (): Promise<string | null> => {
  try {
    const rows = await querySQL(
      "SELECT MAX(value) AS value FROM config WHERE key IN ('last_backup_at', 'last_auto_backup_at') AND value != ''"
    );
    const dates = [rows?.[0]?.value as string | undefined];
    const api = window.electronAPI?.backup;
    if (api) {
      const status = await api.status().catch(() => null);
      dates.push(status?.copies.find((c) => c.kind === 'auto')?.at);
    }
    return dates.filter(Boolean).sort().pop() || null;
  } catch {
    return null;
  }
};
