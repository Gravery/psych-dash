import React, { useState, useEffect, useMemo } from 'react';
import { ArrowRight, Check, X, CircleDollarSign, UserPlus, CalendarPlus, AlertTriangle } from 'lucide-react';
import { querySQL, execSQL } from '../../db/db';
import { useHolidays } from '../../hooks/useHolidays';
import Logo from '../ui/Logo';
import Avatar from '../ui/Avatar';
import ConfirmationsCard from './ConfirmationsCard';
import { useToast } from '../ui/Toast';
import { brl, firstName, greeting, longDate, localDateKey, plural, STATUS_LABEL, statusKey, timeOf, HOLIDAY_LABEL } from '../../utils/format';
import './home.css';
import type { Row } from '../../types/models';

interface DashboardProps {
  onNavigate: (tab: string, intent?: string | null) => void;
  onSelectPatient: (id: string) => void;
  onSelectSession: (id: string) => void;
}

interface OpenItem {
  kind: 'billing' | 'session';
  id: string;
  patient_id: string;
  patient_name: string;
  amount: number;
  date: string;
}

const api = () => window.electronAPI;

const Dashboard: React.FC<DashboardProps> = ({ onNavigate, onSelectPatient, onSelectSession }) => {
  const [stats, setStats] = useState({ activePatients: 0, inactivePatients: 0, pendingPayments: 0, monthlyIncome: 0, lastMonthIncome: 0 });
  const [todaySessions, setTodaySessions] = useState<Row[]>([]);
  const [someActive, setSomeActive] = useState<string[]>([]);
  const [openItems, setOpenItems] = useState<OpenItem[]>([]);
  const [upcoming, setUpcoming] = useState<Record<string, number>>({});
  const [flashId, setFlashId] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const { toast, showToast } = useToast();

  const year = now.getFullYear();
  const { holidays } = useHolidays(year);
  const { holidays: nextYearHolidays } = useHolidays(year + 1);

  const fetchData = async () => {
    // Pacientes com cobrança mensal entram pelos acertos (billing_reminders);
    // somar também as sessões deles contaria o mesmo dinheiro duas vezes.
    const sessionSum = (status: 'paid' | 'pending') =>
      `SELECT SUM(s.payment_value) as total FROM sessions s JOIN patients p ON s.patient_id = p.id
       WHERE s.payment_status = '${status}' AND s.start_time BETWEEN ? AND ? AND s.deleted_at IS NULL
       AND (s.type IS NULL OR s.type = 'session') AND s.status != 'cancelled'
       AND (p.billing_cycle IS NULL OR p.billing_cycle != 'monthly')`;
    try {
      const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
      const todayEnd = new Date(); todayEnd.setHours(23, 59, 59, 999);
      const y = new Date().getFullYear(), m = new Date().getMonth();
      const firstDayMonth = new Date(y, m, 1).toISOString();
      const lastDayMonth = new Date(y, m + 1, 0, 23, 59, 59).toISOString();
      const firstPrev = new Date(y, m - 1, 1).toISOString();
      const lastPrev = new Date(y, m, 0, 23, 59, 59).toISOString();
      const horizon = new Date(); horizon.setDate(horizon.getDate() + 60);

      const [pActive, pInactive, sToday, sPending, bPending, sIncome, bIncome, sPrev, bPrev, sNext, patientsSample] = await Promise.all([
        querySQL("SELECT COUNT(*) as count FROM patients WHERE status = 'active' AND deleted_at IS NULL"),
        querySQL("SELECT COUNT(*) as count FROM patients WHERE status != 'active' AND deleted_at IS NULL"),
        querySQL(
          "SELECT s.*, p.name as patient_name FROM sessions s JOIN patients p ON s.patient_id = p.id WHERE s.start_time BETWEEN ? AND ? AND s.deleted_at IS NULL AND (s.type IS NULL OR s.type = 'session') ORDER BY s.start_time ASC",
          [todayStart.toISOString(), todayEnd.toISOString()]
        ),
        // Pendentes: sessões pendentes + cobranças pendentes
        querySQL(
          sessionSum('pending'),
          [firstDayMonth, lastDayMonth]
        ),
        querySQL(
          "SELECT SUM(amount) as total FROM billing_reminders WHERE status = 'pending' AND due_date BETWEEN ? AND ? AND deleted_at IS NULL",
          [firstDayMonth, lastDayMonth]
        ),
        // Receita: sessões pagas + cobranças pagas
        querySQL(
          sessionSum('paid'),
          [firstDayMonth, lastDayMonth]
        ),
        querySQL(
          "SELECT SUM(amount) as total FROM billing_reminders WHERE status = 'paid' AND due_date BETWEEN ? AND ? AND deleted_at IS NULL",
          [firstDayMonth, lastDayMonth]
        ),
        querySQL(
          sessionSum('paid'),
          [firstPrev, lastPrev]
        ),
        querySQL(
          "SELECT SUM(amount) as total FROM billing_reminders WHERE status = 'paid' AND due_date BETWEEN ? AND ? AND deleted_at IS NULL",
          [firstPrev, lastPrev]
        ),
        querySQL(
          "SELECT start_time FROM sessions WHERE start_time BETWEEN ? AND ? AND deleted_at IS NULL AND status = 'scheduled' AND (type IS NULL OR type = 'session')",
          [todayStart.toISOString(), horizon.toISOString()]
        ),
        querySQL("SELECT name FROM patients WHERE status = 'active' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 5"),
      ]);

      setStats({
        activePatients: pActive?.[0]?.count || 0,
        inactivePatients: pInactive?.[0]?.count || 0,
        pendingPayments: (sPending?.[0]?.total || 0) + (bPending?.[0]?.total || 0),
        monthlyIncome: (sIncome?.[0]?.total || 0) + (bIncome?.[0]?.total || 0),
        lastMonthIncome: (sPrev?.[0]?.total || 0) + (bPrev?.[0]?.total || 0),
      });
      setTodaySessions(sToday || []);
      setSomeActive((patientsSample || []).map((p) => p.name));

      const perDay: Record<string, number> = {};
      (sNext || []).forEach((s) => {
        const k = localDateKey(new Date(s.start_time));
        perDay[k] = (perDay[k] || 0) + 1;
      });
      setUpcoming(perDay);

      // Acertos e sessões em aberto
      const soon = new Date(); soon.setDate(soon.getDate() + 14);
      const past = new Date(); past.setDate(past.getDate() - 45);
      const bills = await querySQL(
        `SELECT b.id, b.patient_id, b.amount, b.due_date, p.name as patient_name FROM billing_reminders b JOIN patients p ON b.patient_id = p.id
         WHERE b.status = 'pending' AND b.deleted_at IS NULL AND b.due_date <= ? ORDER BY b.due_date ASC LIMIT 4`,
        [soon.toISOString()]
      );
      let sessions: Row[] = [];
      const pendingSql = `SELECT s.id, s.patient_id, s.payment_value, s.start_time, p.name as patient_name FROM sessions s JOIN patients p ON s.patient_id = p.id
         WHERE s.payment_status = 'pending' AND s.status IN ('completed', 'missed') AND s.start_time BETWEEN ? AND ?
         AND s.deleted_at IS NULL AND (s.type IS NULL OR s.type = 'session')`;
      try {
        sessions = await querySQL(`${pendingSql} AND (p.billing_cycle IS NULL OR p.billing_cycle != 'monthly') ORDER BY s.start_time DESC LIMIT 4`, [past.toISOString(), new Date().toISOString()]);
      } catch {
        sessions = await querySQL(`${pendingSql} ORDER BY s.start_time DESC LIMIT 4`, [past.toISOString(), new Date().toISOString()]);
      }
      setOpenItems([
        ...(bills || []).map((b) => ({ kind: 'billing' as const, id: b.id, patient_id: b.patient_id, patient_name: b.patient_name, amount: b.amount || 0, date: b.due_date })),
        ...(sessions || []).map((s) => ({ kind: 'session' as const, id: s.id, patient_id: s.patient_id, patient_name: s.patient_name, amount: s.payment_value || 0, date: s.start_time })),
      ].slice(0, 5));
    } catch (err) {
      console.error('Error fetching dashboard stats:', err);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga assíncrona do banco ao montar
    fetchData();
    const tick = setInterval(() => setNow(new Date()), 60000);
    let unsub: (() => void) | null = null;
    const bridge = api(); if (bridge) unsub = bridge.onRefreshData(() => fetchData());
    return () => { clearInterval(tick); if (unsub) unsub(); };
  }, []);

  const changed = () => window.dispatchEvent(new Event('data-changed'));

  const setSessionStatus = async (session: Row, status: string, undoable = true) => {
    const previous = session.status;
    try {
      await execSQL('UPDATE sessions SET status = ? WHERE id = ?', [status, session.id]);
      await api()?.syncBillingReminders?.({ patientId: session.patient_id });
      setFlashId(session.id);
      await fetchData();
      changed();
      if (undoable) {
        const who = firstName(session.patient_name);
        showToast(status === 'completed' ? `Sessão de ${who} marcada como realizada` : `Falta de ${who} registrada`, {
          onUndo: () => setSessionStatus({ ...session, status }, previous, false),
        });
      }
    } catch (err) {
      console.error('Erro ao atualizar sessão:', err);
      showToast('Não foi possível atualizar a sessão.', { type: 'error' });
    }
  };

  const markPaid = async (item: OpenItem) => {
    try {
      if (item.kind === 'billing') {
        const bridge = api(); if (bridge) await bridge.markBillingPaid({ billingId: item.id, paymentMethod: null, amount: item.amount });
        else await execSQL("UPDATE billing_reminders SET status = 'paid', paid_at = CURRENT_TIMESTAMP WHERE id = ?", [item.id]);
      } else {
        await execSQL("UPDATE sessions SET payment_status = 'paid' WHERE id = ?", [item.id]);
      }
      await fetchData();
      changed();
      showToast(`${item.kind === 'billing' ? 'Acerto' : 'Sessão'} de ${firstName(item.patient_name)} marcado como pago`, {
        onUndo: async () => {
          if (item.kind === 'billing') {
            const bridge = api(); if (bridge) await bridge.revertBilling({ billingId: item.id });
            else await execSQL("UPDATE billing_reminders SET status = 'pending', paid_at = NULL WHERE id = ?", [item.id]);
          } else {
            await execSQL("UPDATE sessions SET payment_status = 'pending' WHERE id = ?", [item.id]);
          }
          fetchData();
          changed();
        },
      });
    } catch (err) {
      console.error('Erro ao marcar pagamento:', err);
      showToast('Não foi possível registrar o pagamento.', { type: 'error' });
    }
  };

  const sorted = useMemo(() => [...todaySessions].sort((a, b) => a.start_time.localeCompare(b.start_time)), [todaySessions]);
  const total = sorted.length;
  const done = sorted.filter(s => statusKey(s.status) !== 'scheduled').length;
  const left = total - done;
  const nextSession = sorted.find(s => statusKey(s.status) === 'scheduled' && new Date(s.start_time).getTime() > now.getTime() - 10 * 60000);
  const nowIndex = sorted.findIndex(s => new Date(s.start_time).getTime() > now.getTime());

  const summary = total === 0
    ? 'Nenhuma sessão marcada para hoje.'
    : `Você tem ${total} ${total === 1 ? 'sessão' : 'sessões'} hoje` +
      (left > 0 ? ` e ${left} ${left === 1 ? 'ainda vem' : 'ainda vêm'} pela frente.` : ', todas já resolvidas.') +
      (nextSession ? ` A próxima é com ${firstName(nextSession.patient_name)}, às ${timeOf(nextSession.start_time)}.` : '');

  const horizonList = useMemo(() => {
    const todayKey = localDateKey(now);
    const limit = new Date(now); limit.setDate(limit.getDate() + 60);
    const limitKey = localDateKey(limit);
    return [...holidays, ...nextYearHolidays]
      .filter(h => h.date >= todayKey && h.date <= limitKey)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 3);
  }, [holidays, nextYearHolidays, now]);

  const nowLabel = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  const renderNow = () => (
    <div className="tl-now" aria-label={`Agora são ${nowLabel}`}>
      <span className="tl-now-t">{nowLabel}</span>
      <span className="tl-now-dot" />
      <span className="tl-now-line"><span>agora</span></span>
    </div>
  );

  return (
    <div>
      <header className="ph">
        <div className="col gap-8">
          <p className="t-eyebrow rise">{longDate(now)}</p>
          <h1 className="t-hero rise d1">{greeting(now)}</h1>
          <p className="t-muted rise d2" style={{ maxWidth: 580, fontSize: 16 }}>{summary}</p>
        </div>
        <div className="ph-actions rise d3">
          <button type="button" className="btn-quiet" onClick={() => onNavigate('calendar', 'new-billing')}>
            <CircleDollarSign size={18} /> Lembrete de acerto
          </button>
          <button type="button" className="btn-ghost" onClick={() => onNavigate('patients', 'new-patient')}>
            <UserPlus size={18} /> Novo paciente
          </button>
          <button type="button" className="btn-primary" onClick={() => onNavigate('calendar', 'new-session')}>
            <CalendarPlus size={18} /> Agendar sessão
          </button>
        </div>
      </header>

      <section className="kpis" style={{ marginBottom: 20 }} aria-label="Resumo">
        <button type="button" className="card kpi kpi-today lift rise d2" onClick={() => onNavigate('calendar')}>
          <div className="row between" style={{ width: '100%' }}><p className="t-eyebrow">Hoje</p><ArrowRight size={18} /></div>
          <div className="row gap-16">
            <span className="ring">
              <svg viewBox="0 0 36 36" aria-hidden="true">
                <circle className="trk" cx="18" cy="18" r="15" />
                <circle className="prg" cx="18" cy="18" r="15" style={{ strokeDashoffset: (94.25 * (1 - (total ? done / total : 0))).toFixed(1) }} />
              </svg>
              <span>{done}/{total}</span>
            </span>
            <div>
              <p className="t-kpi">{left}</p>
              <p className="t-sm">{left === 1 ? 'sessão pela frente' : 'sessões pela frente'}</p>
            </div>
          </div>
          <p className="kpi-foot">
            {plural(sorted.filter(s => s.status === 'completed').length, 'realizada', 'realizadas')} · {plural(sorted.filter(s => s.status === 'missed').length, 'falta', 'faltas')}
          </p>
        </button>

        <button type="button" className="card kpi lift rise d3" onClick={() => onNavigate('patients')}>
          <div className="row between" style={{ width: '100%' }}><p className="t-eyebrow">Pacientes ativos</p><ArrowRight size={18} color="var(--ink-2)" /></div>
          <p className="t-kpi">{stats.activePatients}</p>
          <div className="row between kpi-foot" style={{ width: '100%' }}>
            <div className="avs" aria-hidden="true">{someActive.map(n => <Avatar key={n} name={n} />)}</div>
            <span>{stats.inactivePatients} {stats.inactivePatients === 1 ? 'inativo' : 'inativos'}</span>
          </div>
        </button>

        <button type="button" className="card kpi lift rise d4" onClick={() => onNavigate('reports')}>
          <div className="row between" style={{ width: '100%' }}><p className="t-eyebrow">A receber · mês</p><span className="coin pending">$</span></div>
          <p className="t-kpi" key={`p${stats.pendingPayments}`}><span className="pop-in" style={{ display: 'inline-block' }}>{brl(stats.pendingPayments, false)}</span></p>
          <p className="kpi-foot">
            {openItems.length ? `${openItems.length} ${openItems.length === 1 ? 'item em aberto' : 'itens em aberto'} para acompanhar` : 'Nada em atraso por aqui'}
          </p>
        </button>

        <button type="button" className="card kpi lift rise d5" onClick={() => onNavigate('reports')}>
          <div className="row between" style={{ width: '100%' }}><p className="t-eyebrow">Recebido · mês</p><span className="coin paid">$</span></div>
          <p className="t-kpi" style={{ color: 'var(--brand-text)' }} key={`r${stats.monthlyIncome}`}><span className="pop-in" style={{ display: 'inline-block' }}>{brl(stats.monthlyIncome, false)}</span></p>
          <p className="kpi-foot">Mês passado: {brl(stats.lastMonthIncome, false)}</p>
        </button>
      </section>

      <div className="split">
        <section className="card rise d4" aria-labelledby="hoje-h">
          <div className="card-h">
            <div>
              <h2 className="t-h2" id="hoje-h">Linha do dia</h2>
              <p className="t-sm t-muted">Toque no nome para abrir a sessão; marque presença sem sair daqui.</p>
            </div>
            <button type="button" className="link" onClick={() => onNavigate('calendar')}>Agenda completa <ArrowRight size={16} /></button>
          </div>

          {total === 0 ? (
            <div className="free">
              <Logo variant="bare" size={72} />
              <p className="t-h2">Dia livre na agenda.</p>
              <p className="t-muted">Bom momento para colocar os prontuários em dia ou fazer um backup.</p>
              <button type="button" className="btn-ghost" onClick={() => onNavigate('calendar', 'new-session')}>Agendar uma sessão</button>
            </div>
          ) : (
            <div className="tl">
              {sorted.map((s, i) => {
                const st = statusKey(s.status);
                const isNext = nextSession?.id === s.id;
                const paid = s.payment_status === 'paid';
                return (
                  <React.Fragment key={s.id}>
                    {i === nowIndex && renderNow()}
                    <div className={`tl-item rise d${Math.min(i + 1, 6)}`}>
                      <span className="tl-time">{timeOf(s.start_time)}</span>
                      <span className={`tl-dot ${st}`} />
                      <div className={`tl-card ${isNext ? 'is-next' : ''} ${flashId === s.id ? 'flash' : ''}`}>
                        <Avatar name={s.patient_name} size="sm" />
                        <div className="grow">
                          <button type="button" className="tl-name" onClick={() => onSelectSession(s.id)}>{s.patient_name}</button>
                          <p className="t-xs t-muted ellipsis">
                            {st === 'scheduled' && s.confirmed ? <><b className="cf-ok">confirmou</b> · </> : null}
                            {brl(s.payment_value)}{s.notes ? ` · ${s.notes}` : ''}
                          </p>
                        </div>
                        <span className={`chip s-${st}`}>{STATUS_LABEL[st]}</span>
                        <span className={`coin ${paid ? 'paid' : 'pending'}`} title={paid ? 'Pago' : 'Pagamento pendente'} aria-label={paid ? 'Pago' : 'Pagamento pendente'}>$</span>
                        {st === 'scheduled' && (
                          <div className="tl-acts">
                            <button type="button" className="mini ok" onClick={() => setSessionStatus(s, 'completed')} aria-label={`Marcar sessão de ${s.patient_name} como realizada`} title="Realizada">
                              <Check size={16} />
                            </button>
                            <button type="button" className="mini no" onClick={() => setSessionStatus(s, 'missed')} aria-label={`Registrar falta de ${s.patient_name}`} title="Falta">
                              <X size={16} />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}
              {nowIndex === -1 && renderNow()}
            </div>
          )}
        </section>

        <div className="stack">
          <ConfirmationsCard onSelectPatient={onSelectPatient} showToast={showToast} />

          <section className="card rise d5" aria-labelledby="ac-h">
            <div className="card-h">
              <h2 className="t-h2" id="ac-h">A receber</h2>
              <button type="button" className="link" onClick={() => onNavigate('reports')}>Relatórios <ArrowRight size={16} /></button>
            </div>
            {openItems.length === 0 ? (
              <p className="t-sm t-muted">Nenhum acerto ou sessão em aberto nas próximas duas semanas.</p>
            ) : (
              <div className="col">
                {openItems.map(item => (
                  <div className="bill" key={`${item.kind}-${item.id}`}>
                    <Avatar name={item.patient_name} size="sm" />
                    <div className="grow">
                      <button type="button" className="strong ellipsis" style={{ display: 'block', maxWidth: '100%', textAlign: 'left' }} onClick={() => onSelectPatient(item.patient_id)}>
                        {item.patient_name}
                      </button>
                      <p className="t-xs t-muted">
                        {item.kind === 'billing'
                          ? `Acerto · vence ${new Date(item.date).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' })}`
                          : `Sessão de ${new Date(item.date).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' })} · em aberto`}
                      </p>
                    </div>
                    <div className="col" style={{ alignItems: 'flex-end', gap: 6 }}>
                      <b className="num">{brl(item.amount)}</b>
                      <button type="button" className="pay-btn" onClick={() => markPaid(item)}>Marcar pago</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card rise d6" aria-labelledby="hz-h">
            <div className="card-h">
              <h2 className="t-h2" id="hz-h">No horizonte</h2>
              <button type="button" className="link" onClick={() => onNavigate('settings')}>Feriados</button>
            </div>
            {horizonList.length === 0 ? (
              <p className="t-sm t-muted">Nenhum feriado nos próximos 60 dias.</p>
            ) : (
              horizonList.map(h => {
                const d = new Date(h.date + 'T12:00:00');
                const count = upcoming[h.date] || 0;
                return (
                  <div className="hz" key={h.date + h.name}>
                    <div className="hz-date"><b>{d.getDate()}</b><span>{d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')}</span></div>
                    <div className="grow">
                      <p className="strong">{h.name}</p>
                      <p className="t-xs t-muted">Feriado {HOLIDAY_LABEL[h.type]} · {d.toLocaleDateString('pt-BR', { weekday: 'long' })}</p>
                      {count > 0 && (
                        <p className="warn"><AlertTriangle size={14} />{count} {count === 1 ? 'sessão marcada' : 'sessões marcadas'} nesse dia</p>
                      )}
                    </div>
                    {count > 0 && <button type="button" className="btn-ghost btn-sm" onClick={() => onNavigate('calendar')}>Revisar</button>}
                  </div>
                );
              })
            )}
          </section>
        </div>
      </div>
      {toast}
    </div>
  );
};

export default Dashboard;
