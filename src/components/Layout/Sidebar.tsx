import React, { useEffect, useState } from 'react';
import { Home, Users, CalendarDays, BarChart3, SlidersHorizontal, Download, FileSpreadsheet, LogOut, Lock } from 'lucide-react';
import { querySQL } from '../../db/db';
import Logo, { Wordmark } from '../ui/Logo';
import { exportSessionsCSV, getLastBackup, runBackup } from '../../utils/dataExport';
import { relativeDays, timeOf } from '../../utils/format';

interface SidebarProps {
  activeTab: string;
  onTabChange: (tab: string) => void;
  onOpenSession: (id: string) => void;
}

interface NextSession {
  id: string;
  start_time: string;
  patient_name: string;
}

const Sidebar: React.FC<SidebarProps> = ({ activeTab, onTabChange, onOpenSession }) => {
  const [counts, setCounts] = useState({ patients: 0, today: 0 });
  const [next, setNext] = useState<NextSession | null>(null);
  const [lastBackup, setLastBackup] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = async () => {
    try {
      const start = new Date(); start.setHours(0, 0, 0, 0);
      const end = new Date(); end.setHours(23, 59, 59, 999);
      const [p, t, n] = await Promise.all([
        querySQL("SELECT COUNT(*) as count FROM patients WHERE status = 'active' AND deleted_at IS NULL"),
        querySQL(
          "SELECT COUNT(*) as count FROM sessions WHERE start_time BETWEEN ? AND ? AND deleted_at IS NULL AND (type IS NULL OR type = 'session') AND status != 'cancelled'",
          [start.toISOString(), end.toISOString()]
        ),
        querySQL<NextSession>(
          `SELECT s.id, s.start_time, p.name as patient_name FROM sessions s JOIN patients p ON s.patient_id = p.id
           WHERE s.start_time BETWEEN ? AND ? AND s.deleted_at IS NULL AND s.status = 'scheduled'
           AND (s.type IS NULL OR s.type = 'session') ORDER BY s.start_time ASC LIMIT 1`,
          [new Date(Date.now() - 10 * 60000).toISOString(), end.toISOString()]
        ),
      ]);
      setCounts({ patients: p?.[0]?.count || 0, today: t?.[0]?.count || 0 });
      setNext(n?.[0] || null);
      setLastBackup(await getLastBackup());
    } catch (err) {
      console.error('Erro ao carregar resumo do menu:', err);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga assíncrona do banco ao montar
    load();
  }, [activeTab]);

  useEffect(() => {
    const tick = setInterval(() => { setNow(Date.now()); load(); }, 60000);
    const onChange = () => load();
    window.addEventListener('data-changed', onChange);
    window.addEventListener('backup-updated', onChange);
    // Cópia automática feita pelo processo principal.
    const offBackup = window.electronAPI?.backup?.onChange(onChange);
    return () => {
      offBackup?.();
      clearInterval(tick);
      window.removeEventListener('data-changed', onChange);
      window.removeEventListener('backup-updated', onChange);
    };
  }, []);

  const items = [
    { id: 'dashboard', label: 'Início', icon: Home },
    { id: 'patients', label: 'Pacientes', icon: Users, count: counts.patients },
    { id: 'calendar', label: 'Agenda', icon: CalendarDays, count: counts.today },
    { id: 'reports', label: 'Relatórios', icon: BarChart3 },
    { id: 'settings', label: 'Ajustes', icon: SlidersHorizontal },
  ];

  const minutesLeft = next ? Math.round((new Date(next.start_time).getTime() - now) / 60000) : 0;
  const ringOffset = (94.25 * Math.min(1, Math.max(0, minutesLeft) / 60)).toFixed(1);
  const backupAge = relativeDays(lastBackup);

  return (
    <aside className="side" aria-label="Menu principal">
      <button type="button" className="brand" onClick={() => onTabChange('dashboard')} aria-label="Psychdash, início">
        <Logo />
        <Wordmark />
      </button>

      {next && (
        <button type="button" className="side-now" onClick={() => onOpenSession(next.id)}>
          <span className="ring">
            <svg viewBox="0 0 36 36" aria-hidden="true">
              <circle className="trk" cx="18" cy="18" r="15" />
              <circle className="prg" cx="18" cy="18" r="15" style={{ strokeDashoffset: ringOffset }} />
            </svg>
            <span>{minutesLeft > 0 && minutesLeft <= 99 ? `${minutesLeft}′` : timeOf(next.start_time).slice(0, 2) + 'h'}</span>
          </span>
          <span style={{ minWidth: 0 }}>
            <span className="t-eyebrow">Próxima · {timeOf(next.start_time)}</span>
            <b className="ellipsis">{next.patient_name}</b>
            <small>
              {minutesLeft <= 0 ? 'acontecendo agora' : minutesLeft <= 90 ? `começa em ${minutesLeft} min` : `hoje às ${timeOf(next.start_time)}`}
            </small>
          </span>
        </button>
      )}

      <nav className="nav" aria-label="Seções">
        {items.map(item => (
          <button
            key={item.id}
            type="button"
            aria-current={activeTab === item.id ? 'page' : undefined}
            onClick={() => onTabChange(item.id)}
            title={item.label}
          >
            <item.icon size={20} strokeWidth={1.8} />
            <span className="nav-label">{item.label}</span>
            {!!item.count && <span className="nav-count">{item.count}</span>}
          </button>
        ))}
      </nav>

      <div className="side-foot">
        <div className="vault">
          <Lock size={20} strokeWidth={1.8} />
          <span className="vault-text">
            <b>Cofre local</b>
            {backupAge ? `Último backup ${backupAge}` : 'Nenhum backup registrado'}
          </span>
        </div>
        <button type="button" onClick={() => runBackup()} title="Exportar banco (.sqlite)">
          <Download size={18} strokeWidth={1.8} /><span className="nav-label">Fazer backup</span>
        </button>
        <button
          type="button"
          title="Exportar sessões (CSV)"
          onClick={async () => {
            const ok = await exportSessionsCSV();
            if (!ok) alert('Nenhum dado para exportar.');
          }}
        >
          <FileSpreadsheet size={18} strokeWidth={1.8} /><span className="nav-label">Sessões em CSV</span>
        </button>
        <button
          type="button"
          className="out"
          title="Sair"
          onClick={() => {
            sessionStorage.removeItem('is_authenticated');
            window.location.reload();
          }}
        >
          <LogOut size={18} strokeWidth={1.8} /><span className="nav-label">Sair</span>
        </button>
      </div>
    </aside>
  );
};

export default Sidebar;
