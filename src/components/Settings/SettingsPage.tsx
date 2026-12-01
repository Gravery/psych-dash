import React, { useState, useEffect, useRef } from 'react';
import { Sun, Bell, Play, Check, CalendarDays, Plus, Trash2, ShieldCheck, Lock, Download, Upload, FileSpreadsheet, AppWindow, AlertTriangle } from 'lucide-react';
import { execSQL, querySQL } from '../../db/db';
import { Dialog } from '../ui/Overlay';
import { useToast } from '../ui/Toast';
import { ACCENTS, applyAccent, getThemePref, normalizeAccent, setThemePref, type AccentId, type ThemePref } from '../../utils/theme';
import { exportSessionsCSV, getLastBackup, runBackup } from '../../utils/dataExport';
import { relativeDays } from '../../utils/format';
import bellSound from '../../assets/sounds/bell.wav';
import digitalSound from '../../assets/sounds/digital.wav';
import modernSound from '../../assets/sounds/modern.wav';
import './settings.css';

const BRAZIL_STATES = [
  { uf: '', label: 'Selecione um estado...' },
  { uf: 'AC', label: 'Acre (AC)' },
  { uf: 'AL', label: 'Alagoas (AL)' },
  { uf: 'AP', label: 'Amapá (AP)' },
  { uf: 'AM', label: 'Amazonas (AM)' },
  { uf: 'BA', label: 'Bahia (BA)' },
  { uf: 'CE', label: 'Ceará (CE)' },
  { uf: 'DF', label: 'Distrito Federal (DF)' },
  { uf: 'ES', label: 'Espírito Santo (ES)' },
  { uf: 'GO', label: 'Goiás (GO)' },
  { uf: 'MA', label: 'Maranhão (MA)' },
  { uf: 'MT', label: 'Mato Grosso (MT)' },
  { uf: 'MS', label: 'Mato Grosso do Sul (MS)' },
  { uf: 'MG', label: 'Minas Gerais (MG)' },
  { uf: 'PA', label: 'Pará (PA)' },
  { uf: 'PB', label: 'Paraíba (PB)' },
  { uf: 'PR', label: 'Paraná (PR)' },
  { uf: 'PE', label: 'Pernambuco (PE)' },
  { uf: 'PI', label: 'Piauí (PI)' },
  { uf: 'RJ', label: 'Rio de Janeiro (RJ)' },
  { uf: 'RN', label: 'Rio Grande do Norte (RN)' },
  { uf: 'RS', label: 'Rio Grande do Sul (RS)' },
  { uf: 'RO', label: 'Rondônia (RO)' },
  { uf: 'RR', label: 'Roraima (RR)' },
  { uf: 'SC', label: 'Santa Catarina (SC)' },
  { uf: 'SP', label: 'São Paulo (SP)' },
  { uf: 'SE', label: 'Sergipe (SE)' },
  { uf: 'TO', label: 'Tocantins (TO)' },
];

const sounds = [
  { id: 'bell', label: 'Sino clássico', url: bellSound },
  { id: 'digital', label: 'Bipe digital', url: digitalSound },
  { id: 'modern', label: 'Ding moderno', url: modernSound },
];

const saveConfig = (key: string, value: string) =>
  execSQL("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)", [key, value]);

const SettingsPage: React.FC = () => {
  const [theme, setTheme] = useState<ThemePref>(getThemePref());
  const [accent, setAccent] = useState<AccentId>('musgo');
  const [startWithWindows, setStartWithWindows] = useState(false);
  const [executionMode, setExecutionMode] = useState('desktop');
  const [notificationSound, setNotificationSound] = useState('bell');
  const [notificationLeadTime, setNotificationLeadTime] = useState('5');
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [clinicState, setClinicState] = useState('SP');
  const [clinicCity, setClinicCity] = useState('');
  const [customHolidays, setCustomHolidays] = useState<any[]>([]);
  const [newHolidayDate, setNewHolidayDate] = useState('');
  const [newHolidayName, setNewHolidayName] = useState('');
  const [freshHoliday, setFreshHoliday] = useState<string | null>(null);
  const [notifPermission, setNotifPermission] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'denied');
  const [playing, setPlaying] = useState<string | null>(null);
  const [lastBackup, setLastBackup] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const savedCity = useRef('');
  const { toast, showToast } = useToast();

  const loadCustomHolidays = async () => {
    try {
      const list: any = await querySQL("SELECT id, date, name, type FROM custom_holidays ORDER BY date ASC");
      if (Array.isArray(list)) {
        setCustomHolidays(list);
      }
    } catch (e) {
      console.warn('custom_holidays ainda não acessível:', e);
    }
  };

  useEffect(() => {
    const loadSettings = async () => {
      try {
        const rows: any = await querySQL(
          "SELECT key, value FROM config WHERE key IN ('accent_color', 'execution_mode', 'start_with_windows', 'notification_sound', 'notification_lead_time', 'notifications_enabled', 'clinic_state', 'clinic_city')"
        );
        rows?.forEach((row: any) => {
          if (row.key === 'accent_color') setAccent(normalizeAccent(row.value));
          if (row.key === 'execution_mode') setExecutionMode(row.value);
          if (row.key === 'start_with_windows') setStartWithWindows(row.value === 'true');
          if (row.key === 'notification_sound') setNotificationSound(row.value);
          if (row.key === 'notification_lead_time') setNotificationLeadTime(row.value);
          if (row.key === 'notifications_enabled') setNotificationsEnabled(row.value === 'true');
          if (row.key === 'clinic_state') setClinicState(row.value);
          if (row.key === 'clinic_city') { setClinicCity(row.value); savedCity.current = row.value; }
        });
      } catch (err) {
        console.error('Erro ao carregar configurações:', err);
      }
      await loadCustomHolidays();
      setLastBackup(await getLastBackup());
    };
    loadSettings();
    const sync = () => setTheme(getThemePref());
    window.addEventListener('theme-changed', sync);
    return () => window.removeEventListener('theme-changed', sync);
  }, []);

  /** Cada ajuste é salvo na hora, sem botão de salvar. */
  const persist = async (pairs: [string, string][], message = 'Ajuste salvo', events: string[] = ['config-updated']) => {
    try {
      for (const [key, value] of pairs) await saveConfig(key, value);
      events.forEach(ev => window.dispatchEvent(new Event(ev)));
      showToast(message);
    } catch (err) {
      console.error('Erro ao salvar:', err);
      showToast('Falha ao salvar o ajuste.', { type: 'error' });
    }
  };

  const chooseTheme = (pref: ThemePref) => {
    setTheme(pref);
    setThemePref(pref);
  };

  const chooseAccent = (id: AccentId) => {
    setAccent(id);
    applyAccent(id);
    persist([['accent_color', id]], 'Cor de destaque atualizada');
  };

  const toggleNotifications = () => {
    const next = !notificationsEnabled;
    setNotificationsEnabled(next);
    persist([['notifications_enabled', String(next)]], next ? 'Alertas ativados' : 'Alertas desativados');
  };

  const chooseSound = (id: string) => {
    setNotificationSound(id);
    persist([['notification_sound', id]], 'Som de alerta atualizado');
  };

  const chooseLead = (value: string) => {
    setNotificationLeadTime(value);
    persist([['notification_lead_time', value]], `Aviso ${value} minutos antes`);
  };

  const toggleStartWithWindows = async () => {
    const next = !startWithWindows;
    setStartWithWindows(next);
    await persist([['start_with_windows', String(next)]], next ? 'O psychdash vai abrir com o Windows' : 'Inicialização automática desligada');
    if ((window as any).electronAPI) {
      (window as any).electronAPI.updateAppSettings({ startWithWindows: next });
    }
  };

  const chooseMode = (mode: string) => {
    setExecutionMode(mode);
    persist([['execution_mode', mode]], mode === 'desktop' ? 'Modo aplicativo selecionado' : 'Modo navegador selecionado');
  };

  const chooseState = (uf: string) => {
    setClinicState(uf);
    persist([['clinic_state', uf]], 'Estado atualizado: feriados recarregados', ['config-updated', 'holidays-updated']);
  };

  const saveCity = () => {
    if (clinicCity.trim() === savedCity.current) return;
    savedCity.current = clinicCity.trim();
    persist([['clinic_city', clinicCity.trim()]], 'Cidade atualizada', ['config-updated', 'holidays-updated']);
  };

  const handleAddCustomHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHolidayDate || !newHolidayName.trim()) return;
    try {
      const id = crypto.randomUUID();
      await execSQL(
        "INSERT INTO custom_holidays (id, date, name, type) VALUES (?, ?, ?, ?)",
        [id, newHolidayDate, newHolidayName.trim(), 'municipal']
      );
      setNewHolidayDate('');
      setNewHolidayName('');
      setFreshHoliday(id);
      await loadCustomHolidays();
      window.dispatchEvent(new Event('holidays-updated'));
      showToast('Feriado adicionado à agenda');
    } catch (err) {
      console.error('Erro ao adicionar feriado customizado:', err);
    }
  };

  const handleDeleteCustomHoliday = async (id: string) => {
    try {
      await execSQL("DELETE FROM custom_holidays WHERE id = ?", [id]);
      await loadCustomHolidays();
      window.dispatchEvent(new Event('holidays-updated'));
      showToast('Feriado removido');
    } catch (err) {
      console.error('Erro ao excluir feriado customizado:', err);
    }
  };

  const speakTestFallback = () => {
    if ('speechSynthesis' in window) {
      const utterance = new SpeechSynthesisUtterance('Teste de áudio do psychdash');
      utterance.lang = 'pt-BR';
      window.speechSynthesis.speak(utterance);
    }
  };

  const testSound = (id: string) => {
    const sound = sounds.find(s => s.id === id);
    if (!sound) return;
    setPlaying(id);
    setTimeout(() => setPlaying(p => (p === id ? null : p)), 1400);
    try {
      const audio = new Audio(sound.url);
      audio.volume = 1.0;
      audio.play().catch(e => {
        console.warn('Som de teste bloqueado, usando voz:', e);
        speakTestFallback();
      });
    } catch {
      speakTestFallback();
    }
  };

  const requestNotifPermission = async () => {
    const permission = await Notification.requestPermission();
    setNotifPermission(permission);
    if (permission === 'granted') {
      new Notification('psychdash', { body: 'Notificações ativadas com sucesso!' });
    }
  };

  const testNotification = () => {
    testSound(notificationSound);
    if (notifPermission === 'granted') {
      new Notification('psychdash · teste de alerta', { body: `Este é o aviso que aparece ${notificationLeadTime} minutos antes de cada sessão.` });
    } else {
      showToast('Teste tocado. Permita as notificações para ver o aviso.');
    }
  };

  const doBackup = async () => {
    const ok = await runBackup();
    setLastBackup(await getLastBackup());
    if (ok) showToast('Cópia de segurança criada');
  };

  const doImport = async () => {
    setShowImport(false);
    if ((window as any).electronAPI) {
      const res = await (window as any).electronAPI.db.import();
      if (res.success) {
        showToast('Banco importado! Reiniciando o aplicativo…');
        setTimeout(() => window.location.reload(), 2000);
      } else if (res.error) {
        showToast(`Erro na importação: ${res.error}`, { type: 'error' });
      }
    } else {
      showToast('A importação funciona no aplicativo desktop.', { type: 'error' });
    }
  };

  const backupAge = relativeDays(lastBackup);

  return (
    <div>
      <header className="ph">
        <div className="col gap-8">
          <p className="t-eyebrow rise">Ajustes</p>
          <h1 className="t-hero rise d1">Do seu jeito.</h1>
          <p className="t-muted rise d2">Cada mudança é salva na hora: aparência, alertas, feriados da sua cidade e a segurança dos seus dados.</p>
        </div>
      </header>

      <div className="settings">
        <div className="stack">
          <section className="card rise d2" aria-labelledby="ap-h">
            <div className="sec-h">
              <span className="sec-ico"><Sun size={20} /></span>
              <div><h2 className="t-h2" id="ap-h">Aparência</h2><p className="desc">Muda na hora, sem reiniciar.</p></div>
            </div>
            <div className="field" style={{ marginBottom: 18 }}>
              <span className="lbl">Tema</span>
              <div className="seg" role="group" aria-label="Tema">
                {([['light', 'Claro'], ['dark', 'Escuro'], ['system', 'Sistema']] as const).map(([id, label]) => (
                  <button key={id} type="button" aria-pressed={theme === id} onClick={() => chooseTheme(id)}>{label}</button>
                ))}
              </div>
            </div>
            <div className="field">
              <span className="lbl">Cor de destaque</span>
              <div className="swatches" role="group" aria-label="Cor de destaque">
                {ACCENTS.map(a => (
                  <button key={a.id} type="button" className="sw" aria-pressed={accent === a.id} onClick={() => chooseAccent(a.id)}>
                    <span className="sw-dot" style={{ background: a.hex }}><Check size={20} /></span>
                    {a.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="preview" aria-label="Prévia">
              <span className="chip s-completed">Realizada</span>
              <span className="chip p-paid">Pago</span>
              <span className="grow" />
              <span className="btn-primary" style={{ minHeight: 40, pointerEvents: 'none' }}>Assim fica</span>
            </div>
          </section>

          <section className="card rise d3" aria-labelledby="al-h">
            <div className="sec-h">
              <span className="sec-ico"><Bell size={20} /></span>
              <div><h2 className="t-h2" id="al-h">Alertas de sessão</h2><p className="desc">Um aviso visual e sonoro antes de cada atendimento.</p></div>
            </div>
            <div className="set-row">
              <div><p className="strong">Habilitar alertas</p><p className="desc">Ativa som e avisos de agendamento.</p></div>
              <button type="button" className="switch" role="switch" aria-checked={notificationsEnabled} aria-label="Habilitar alertas" onClick={toggleNotifications} />
            </div>
            <div className={notificationsEnabled ? 'live-sec' : 'live-sec muted-sec'}>
              <div className="field" style={{ padding: '14px 0', borderTop: '1px solid var(--line)' }}>
                <span className="lbl">Som de alerta</span>
                <div className="col gap-8">
                  {sounds.map(s => (
                    <div key={s.id} className={`sound ${notificationSound === s.id ? 'on' : ''} ${playing === s.id ? 'playing' : ''}`}>
                      <button type="button" className="sound-pick" aria-pressed={notificationSound === s.id} onClick={() => chooseSound(s.id)}>
                        <span className="radio" />{s.label}
                      </button>
                      <span className="waves" aria-hidden="true"><i /><i /><i /><i /></span>
                      <button type="button" className="icon-btn sm" aria-label={`Ouvir ${s.label}`} onClick={() => testSound(s.id)}><Play size={16} /></button>
                    </div>
                  ))}
                </div>
              </div>
              <div className="set-row">
                <div><p className="strong">Antecedência</p><p className="desc">Quanto tempo antes avisar.</p></div>
                <div className="seg" role="group" aria-label="Antecedência">
                  {['5', '10', '15'].map(v => (
                    <button key={v} type="button" aria-pressed={notificationLeadTime === v} onClick={() => chooseLead(v)}>{v} min</button>
                  ))}
                </div>
              </div>
              <div className="set-row">
                <div><p className="strong">Permissão do sistema</p><p className="desc">Avisos aparecem mesmo com a janela minimizada.</p></div>
                <div className="row gap-8">
                  {notifPermission === 'granted' ? (
                    <span className="chip s-completed">Permitida</span>
                  ) : (
                    <button type="button" className="btn-ghost btn-sm" onClick={requestNotifPermission}>Permitir</button>
                  )}
                  <button type="button" className="btn-ghost btn-sm" onClick={testNotification}>Testar</button>
                </div>
              </div>
            </div>
          </section>

          <section className="card rise d4" aria-labelledby="sy-h">
            <div className="sec-h">
              <span className="sec-ico"><AppWindow size={20} /></span>
              <div><h2 className="t-h2" id="sy-h">Sistema</h2><p className="desc">Banco de dados SQLite, guardado neste computador.</p></div>
            </div>
            <div className="set-row">
              <div><p className="strong">Iniciar com o Windows</p><p className="desc">O consultório abre sozinho ao ligar o computador.</p></div>
              <button type="button" className="switch" role="switch" aria-checked={startWithWindows} aria-label="Iniciar com o Windows" onClick={toggleStartWithWindows} />
            </div>
            <div className="set-row">
              <div><p className="strong">Modo de execução</p><p className="desc">Janela própria ou aba do navegador.</p></div>
              <div className="seg" role="group" aria-label="Modo de execução">
                <button type="button" aria-pressed={executionMode === 'desktop'} onClick={() => chooseMode('desktop')}>Aplicativo</button>
                <button type="button" aria-pressed={executionMode === 'browser'} onClick={() => chooseMode('browser')}>Navegador</button>
              </div>
            </div>
          </section>
        </div>

        <div className="stack">
          <section className="card rise d3" aria-labelledby="fe-h">
            <div className="sec-h">
              <span className="sec-ico sun"><CalendarDays size={20} /></span>
              <div><h2 className="t-h2" id="fe-h">Feriados</h2><p className="desc">Nacionais e estaduais entram sozinhos na agenda.</p></div>
            </div>
            <div className="form-grid" style={{ marginBottom: 18 }}>
              <div className="field">
                <label className="lbl" htmlFor="uf">Estado</label>
                <select id="uf" value={clinicState} onChange={e => chooseState(e.target.value)}>
                  {BRAZIL_STATES.map(st => <option key={st.uf} value={st.uf}>{st.label}</option>)}
                </select>
              </div>
              <div className="field">
                <label className="lbl" htmlFor="city">Cidade</label>
                <input
                  id="city"
                  type="text"
                  placeholder="Ex: Campinas, Curitiba…"
                  value={clinicCity}
                  onChange={e => setClinicCity(e.target.value)}
                  onBlur={saveCity}
                  onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                />
              </div>
            </div>
            <p className="lbl" style={{ marginBottom: 4 }}>Feriados municipais e locais</p>
            {customHolidays.length === 0 ? (
              <p className="t-sm t-muted">Cadastre datas da sua cidade que não constam nas listas nacionais e estaduais.</p>
            ) : (
              <div className="col">
                {customHolidays.map((h: any) => {
                  const d = new Date(h.date + 'T12:00:00');
                  return (
                    <div key={h.id} className={`hrow ${freshHoliday === h.id ? 'fresh' : ''}`}>
                      <div className="hol-d"><b>{d.getDate()}</b><span>{d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')}</span></div>
                      <div className="grow"><p className="strong">{h.name}</p><p className="desc">Municipal · {d.getFullYear()}</p></div>
                      <button type="button" className="icon-btn sm plain danger" aria-label={`Excluir feriado ${h.name}`} onClick={() => handleDeleteCustomHoliday(h.id)}><Trash2 size={16} /></button>
                    </div>
                  );
                })}
              </div>
            )}
            <form className="add-row" onSubmit={handleAddCustomHoliday}>
              <div className="field">
                <label className="lbl" htmlFor="hn">Nome</label>
                <input id="hn" type="text" placeholder="Ex: Aniversário da cidade" value={newHolidayName} onChange={e => setNewHolidayName(e.target.value)} required />
              </div>
              <div className="field">
                <label className="lbl" htmlFor="hd">Data</label>
                <input id="hd" type="date" value={newHolidayDate} onChange={e => setNewHolidayDate(e.target.value)} required />
              </div>
              <button type="submit" className="btn-primary" disabled={!newHolidayName.trim() || !newHolidayDate}><Plus size={18} /> Adicionar</button>
            </form>
          </section>

          <section className="card rise d4" aria-labelledby="bk-h">
            <div className="sec-h">
              <span className="sec-ico"><ShieldCheck size={20} /></span>
              <div><h2 className="t-h2" id="bk-h">Dados e backup</h2><p className="desc">Tudo fica no seu computador. O backup é o seu seguro.</p></div>
            </div>
            <div className="vault-big">
              <span className="ico"><Lock size={28} /></span>
              <div>
                <b>{backupAge ? `Último backup ${backupAge}` : 'Nenhum backup registrado'}</b>
                <p>{lastBackup ? new Date(lastBackup).toLocaleString('pt-BR', { dateStyle: 'long', timeStyle: 'short' }) + ' · recomendamos um por semana' : 'Salve uma cópia completa dos seus pacientes e atendimentos.'}</p>
              </div>
            </div>
            <div className="btn-row">
              <button type="button" className="btn-primary" onClick={doBackup}><Download size={18} /> Exportar backup</button>
              <button type="button" className="btn-ghost" onClick={() => setShowImport(true)}><Upload size={18} /> Importar dados</button>
            </div>
            <div className="btn-row" style={{ marginTop: 8 }}>
              <button
                type="button"
                className="btn-quiet"
                onClick={async () => { if (!(await exportSessionsCSV())) showToast('Nenhum dado para exportar.', { type: 'error' }); }}
              >
                <FileSpreadsheet size={18} /> Sessões em CSV
              </button>
            </div>
          </section>
        </div>
      </div>

      {showImport && (
        <Dialog alert labelledBy="im-h" onClose={() => setShowImport(false)}>
          <h2 className="t-h1" id="im-h">Importar dados?</h2>
          <p className="tip pop">
            <AlertTriangle size={16} />
            <span>A importação substitui <b>todos</b> os dados atuais. Antes disso, um backup automático do banco em uso é criado na pasta do aplicativo.</span>
          </p>
          <div className="row gap-8" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn-quiet" onClick={() => setShowImport(false)}>Cancelar</button>
            <button type="button" className="btn-danger" onClick={doImport}>Escolher arquivo e substituir</button>
          </div>
        </Dialog>
      )}
      {toast}
    </div>
  );
};

export default SettingsPage;
