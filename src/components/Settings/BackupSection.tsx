import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, Lock, Download, Upload, FileSpreadsheet, AlertTriangle, FolderOpen, FolderCog, RotateCcw, Cloud, RefreshCw } from 'lucide-react';
import { Dialog } from '../ui/Overlay';
import { exportSessionsCSV, getLastBackup, runBackup } from '../../utils/dataExport';
import { relativeDays } from '../../utils/format';
import type { BackupCopy, BackupResult, BackupStatus } from '../../types/electron';

type ShowToast = (message: string, opts?: { type?: 'success' | 'error' }) => void;

const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'long', timeStyle: 'short' });
const shortWhen = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(/\./g, '');
const sizeOf = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`);
/** Só o fim do caminho cabe na tela; o caminho inteiro fica no title. */
const shortPath = (p: string) => {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts.length > 3 ? `…\\${parts.slice(-3).join('\\')}` : p;
};

/** "Dados e backup" em Ajustes: cópia automática diária, pasta, restauração e exportação manual. */
const BackupSection: React.FC<{ showToast: ShowToast }> = ({ showToast }) => {
  const api = window.electronAPI?.backup;
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [lastBackup, setLastBackup] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [restoring, setRestoring] = useState<BackupCopy | null>(null);

  const refresh = useCallback(async () => {
    setLastBackup(await getLastBackup());
    if (api) setStatus(await api.status());
  }, [api]);

  useEffect(() => {
    refresh();
    return api?.onChange(() => refresh());
  }, [api, refresh]);

  /** Executa uma ação do backup, mostra o resultado e atualiza a tela. */
  const act = async (key: string, run: () => Promise<BackupResult>, okMessage: string) => {
    setBusy(key);
    try {
      const res = await run();
      setStatus(res.status);
      setLastBackup(await getLastBackup());
      window.dispatchEvent(new Event('backup-updated'));
      if (res.canceled) return;
      if (res.success) showToast(res.status.lastError || okMessage, res.status.lastError ? { type: 'error' } : undefined);
      else showToast(res.error || 'Não foi possível fazer a cópia.', { type: 'error' });
    } catch (err) {
      showToast(`Não foi possível concluir: ${(err as Error).message}`, { type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const doExport = async () => {
    const ok = await runBackup();
    setLastBackup(await getLastBackup());
    if (ok) showToast('Cópia de segurança exportada');
  };

  const afterReplace = (res: { success: boolean; error?: string }, message: string) => {
    if (res.success) {
      showToast(message);
      setTimeout(() => window.location.reload(), 2000);
    } else if (res.error) {
      showToast(`Não foi possível restaurar: ${res.error}`, { type: 'error' });
    }
  };

  const doImport = async () => {
    setShowImport(false);
    if (!window.electronAPI) {
      showToast('A importação funciona no aplicativo desktop.', { type: 'error' });
      return;
    }
    afterReplace(await window.electronAPI.db.import(), 'Banco importado! Reiniciando o aplicativo…');
  };

  const doRestore = async () => {
    const copy = restoring;
    setRestoring(null);
    if (!copy || !api) return;
    setBusy('restore');
    afterReplace(await api.restore(copy.location, copy.name), 'Cópia restaurada! Reiniciando o aplicativo…');
    setBusy(null);
  };

  const backupAge = relativeDays(lastBackup);
  const autoOn = !!status?.enabled;
  const lastAuto = status?.lastAt;

  // Título e linha de apoio do cartão escuro.
  let headline = backupAge ? `Último backup ${backupAge}` : 'Nenhum backup registrado';
  let detail = lastBackup ? `${when(lastBackup)}` : 'Salve uma cópia completa dos seus pacientes e atendimentos.';
  if (api && status) {
    if (autoOn && lastAuto && relativeDays(lastAuto) === 'hoje') headline = 'Cópia automática feita hoje';
    detail = autoOn
      ? `${lastBackup ? when(lastBackup) + ' · ' : ''}${status.usingDefault ? 'guardada neste computador' : 'guardada na pasta escolhida'}`
      : `${lastBackup ? when(lastBackup) + ' · ' : ''}cópia automática desligada`;
  }

  return (
    <section className="card rise d4" aria-labelledby="bk-h">
      <div className="sec-h">
        <span className="sec-ico"><ShieldCheck size={20} /></span>
        <div><h2 className="t-h2" id="bk-h">Dados e backup</h2><p className="desc">Tudo fica no seu computador. O backup é o seu seguro.</p></div>
      </div>

      <div className="vault-big">
        <span className="ico"><Lock size={28} /></span>
        <div>
          <b>{headline}</b>
          <p>{detail}</p>
        </div>
      </div>

      {api && status ? (
        <>
          <div className="set-row">
            <div>
              <p className="strong">Cópia automática diária</p>
              <p className="desc">
                Uma por dia, ao abrir o app. Guarda {status.policy.daily} diárias, {status.policy.weekly} semanais e {status.policy.monthly} mensais.
              </p>
            </div>
            <button
              type="button"
              className="switch"
              role="switch"
              aria-checked={autoOn}
              aria-label="Cópia automática diária"
              disabled={busy !== null}
              onClick={() => act('toggle', () => api.setEnabled(!autoOn), autoOn ? 'Cópia automática desligada' : 'Cópia automática ligada')}
            />
          </div>

          <div className={autoOn ? 'live-sec' : 'live-sec muted-sec'}>
            <div className="set-row">
              <div style={{ minWidth: 0 }}>
                <p className="strong">Onde ficam as cópias</p>
                <p className="desc ellipsis" title={status.dir}>
                  {status.usingDefault ? 'Neste computador' : shortPath(status.dir)}
                </p>
              </div>
              <div className="row gap-8" style={{ flex: 'none' }}>
                <button type="button" className="icon-btn sm" aria-label="Abrir a pasta das cópias" title="Abrir a pasta" onClick={() => api.openDir()}>
                  <FolderOpen size={16} />
                </button>
                <button type="button" className="btn-ghost btn-sm" disabled={busy !== null} onClick={() => act('dir', api.chooseDir, 'Pasta escolhida e primeira cópia salva nela')}>
                  <FolderCog size={16} /> {status.usingDefault ? 'Escolher pasta' : 'Trocar'}
                </button>
              </div>
            </div>

            {status.usingDefault ? (
              <p className="tip sky" style={{ marginBottom: 12 }}>
                <Cloud size={16} />
                <span>Se o computador quebrar ou for roubado, cópias nesta pasta vão junto. Escolha uma pasta do <b>OneDrive</b>, <b>Google Drive</b> ou um pen drive para guardar fora dele.</span>
              </p>
            ) : (
              <button type="button" className="btn-quiet btn-sm" style={{ marginBottom: 12 }} disabled={busy !== null} onClick={() => act('reset', api.resetDir, 'As cópias voltam para a pasta do aplicativo')}>
                Voltar para a pasta do aplicativo
              </button>
            )}

            {status.lastError && (
              <p className="tip pop" role="alert" style={{ marginBottom: 12 }}>
                <AlertTriangle size={16} /><span>{status.lastError}</span>
              </p>
            )}
          </div>

          <div className="bk-list" aria-labelledby="bk-copies">
            <div className="row between">
              <p className="lbl" id="bk-copies">Cópias recentes</p>
              <button type="button" className="btn-quiet btn-sm" disabled={busy !== null} onClick={() => act('run', api.runNow, 'Cópia feita agora')}>
                <RefreshCw size={16} className={busy === 'run' ? 'spin' : undefined} /> Fazer cópia agora
              </button>
            </div>
            {status.copies.length === 0 ? (
              <p className="t-sm t-muted">A primeira cópia aparece aqui alguns segundos depois de abrir o app.</p>
            ) : (
              status.copies.map((c) => (
                <div key={c.location + c.name} className="bk-row">
                  <div className="grow" style={{ minWidth: 0 }}>
                    <p className="strong">{shortWhen(c.at)}</p>
                    <p className="desc">
                      {sizeOf(c.size)} · {c.kind === 'safety' ? 'dados de antes de uma restauração' : c.location === 'app' ? 'pasta do aplicativo' : 'pasta escolhida'}
                    </p>
                  </div>
                  <button type="button" className="btn-quiet btn-sm" disabled={busy !== null} onClick={() => setRestoring(c)} aria-label={`Restaurar a cópia de ${shortWhen(c.at)}`}>
                    <RotateCcw size={16} /> Restaurar
                  </button>
                </div>
              ))
            )}
          </div>
        </>
      ) : (
        <p className="t-sm t-muted" style={{ marginBottom: 14 }}>A cópia automática diária funciona no aplicativo instalado. Aqui, exporte o backup de vez em quando.</p>
      )}

      <div className="btn-row" style={{ marginTop: 14 }}>
        <button type="button" className="btn-primary" onClick={doExport}><Download size={18} /> Exportar backup</button>
        <button type="button" className="btn-ghost" onClick={() => setShowImport(true)}><Upload size={18} /> Importar dados</button>
        <button
          type="button"
          className="btn-quiet"
          onClick={async () => { if (!(await exportSessionsCSV())) showToast('Nenhum dado para exportar.', { type: 'error' }); }}
        >
          <FileSpreadsheet size={18} /> Sessões em CSV
        </button>
      </div>

      {showImport && (
        <Dialog alert labelledBy="im-h" onClose={() => setShowImport(false)}>
          <h2 className="t-h1" id="im-h">Importar dados?</h2>
          <p className="tip pop">
            <AlertTriangle size={16} />
            <span>A importação substitui <b>todos</b> os dados atuais. Antes disso, o banco em uso é copiado e aparece em "Cópias recentes".</span>
          </p>
          <div className="row gap-8" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn-quiet" onClick={() => setShowImport(false)}>Cancelar</button>
            <button type="button" className="btn-danger" onClick={doImport}>Escolher arquivo e substituir</button>
          </div>
        </Dialog>
      )}

      {restoring && (
        <Dialog alert labelledBy="rs-h" onClose={() => setRestoring(null)}>
          <h2 className="t-h1" id="rs-h">Restaurar esta cópia?</h2>
          <p className="t-muted">Cópia de <b>{when(restoring.at)}</b>.</p>
          <p className="tip pop">
            <AlertTriangle size={16} />
            <span>Os dados atuais serão substituídos pelos desta cópia; o que foi registrado depois dela some da tela. Antes disso, o banco em uso é copiado e aparece nesta lista, então dá para voltar atrás.</span>
          </p>
          <div className="row gap-8" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn-quiet" onClick={() => setRestoring(null)}>Cancelar</button>
            <button type="button" className="btn-danger" onClick={doRestore}>Restaurar cópia</button>
          </div>
        </Dialog>
      )}
    </section>
  );
};

export default BackupSection;
