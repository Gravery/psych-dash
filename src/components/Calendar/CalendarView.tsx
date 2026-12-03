import React, { useState, useEffect, useMemo } from 'react';
import { ChevronLeft, ChevronRight, Plus, CalendarPlus, CircleDollarSign, Repeat, Flag } from 'lucide-react';
import { querySQL, execSQL } from '../../db/db';
import { useHolidays } from '../../hooks/useHolidays';
import { getCalendarCacheKey, getCalendarCache, setCalendarCache, invalidateCalendarCache } from '../../utils/calendarCache';
import SessionDialog from './SessionDialog';
import BillingDialog from './BillingDialog';
import Avatar from '../ui/Avatar';
import Logo from '../ui/Logo';
import { Dialog, Drawer, CloseButton } from '../ui/Overlay';
import { useToast } from '../ui/Toast';
import { HOLIDAY_LABEL, RECURRENCE_LABEL, STATUS_LABEL, brl, firstName, moneyInput, parseMoney, shortName, statusKey, timeOf } from '../../utils/format';
import './calendar.css';
import type { Row } from '../../types/models';

const getLocalDateString = (date: Date) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const HOUR_PX = 56;
const FIRST_HOUR = 7;
const LAST_HOUR = 21;
const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
/** Itens visíveis por dia na visão de mês antes do "+N mais". */
const DAY_LIMIT = 5;

/** Horário curto para caber o nome no mês: "8h", "9h30". */
const compactTime = (iso: string) => {
  const d = new Date(iso);
  const m = d.getMinutes();
  return `${d.getHours()}h${m ? String(m).padStart(2, '0') : ''}`;
};

interface CalendarViewProps {
  intent?: string | null;
  onIntentHandled?: () => void;
  onOpenSession?: (id: string) => void;
}

const CalendarView: React.FC<CalendarViewProps> = ({ intent, onIntentHandled, onOpenSession }) => {
  const [currentDate, setCurrentDate] = useState(new Date());
  const [viewMode, setViewMode] = useState<'month' | 'week'>('month');
  const { isHoliday } = useHolidays(currentDate.getFullYear());

  const initialKey = getCalendarCacheKey('month', currentDate);
  const initialCache = getCalendarCache(initialKey);

  const [sessions, setSessions] = useState<Row[]>(() => initialCache?.sessions || []);
  const [billings, setBillings] = useState<Row[]>(() => initialCache?.billings || []);
  const [patients, setPatients] = useState<Row[]>(() => initialCache?.patients || []);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showBillingModal, setShowBillingModal] = useState(false);
  const [selectedSession, setSelectedSession] = useState<Row | null>(null);
  const [selectedBilling, setSelectedBilling] = useState<Row | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [filterType, setFilterType] = useState<'all' | 'sessions' | 'billings'>('all');
  const [selectedDay, setSelectedDay] = useState(() => getLocalDateString(new Date()));
  const [expandedDays, setExpandedDays] = useState<string[]>([]);
  const toggleDay = (key: string) =>
    setExpandedDays(list => (list.includes(key) ? list.filter(k => k !== key) : [...list, key]));
  const [now, setNow] = useState(() => new Date());
  const { toast, showToast } = useToast();

  const [newSession, setNewSession] = useState({
    patient_id: '',
    date: '',
    time: '',
    recurrence: 'none',
    payment_value: '',
    notes: ''
  });

  const [newBilling, setNewBilling] = useState({
    patient_id: '',
    date: getLocalDateString(new Date()),
    amount: '',
    notes: ''
  });

  const isRefreshing = React.useRef(false);

  const fetchData = async (silent = false, forceRefresh = false) => {
    const cacheKey = getCalendarCacheKey(viewMode, currentDate);
    const cached = getCalendarCache(cacheKey);

    if (cached && !forceRefresh) {
      setSessions(cached.sessions);
      setBillings(cached.billings);
      if (cached.patients?.length) {
        setPatients(cached.patients);
      }
      const isFresh = Date.now() - cached.fetchedAt < 5 * 60 * 1000;
      if (isFresh) {
        return;
      }
      silent = true;
    }

    if (isRefreshing.current) return;

    if (!silent) setIsLoading(true);
    isRefreshing.current = true;

    try {
      let start, end;
      if (viewMode === 'month') {
        const year = currentDate.getFullYear();
        const month = currentDate.getMonth();
        const firstDayOfMonth = new Date(year, month, 1).getDay();
        const startDate = new Date(year, month, 1);
        startDate.setDate(startDate.getDate() - firstDayOfMonth);

        const lastDayOfMonth = new Date(year, month + 1, 0);
        const endDate = new Date(lastDayOfMonth);
        endDate.setDate(lastDayOfMonth.getDate() + (6 - lastDayOfMonth.getDay()));
        endDate.setHours(23, 59, 59, 999);

        start = startDate.toISOString();
        end = endDate.toISOString();
      } else {
        const d = new Date(currentDate);
        const day = d.getDay();
        const diff = d.getDate() - day;
        const weekStart = new Date(d.setDate(diff));
        weekStart.setHours(0, 0, 0, 0);
        const weekEnd = new Date(weekStart);
        weekEnd.setDate(weekEnd.getDate() + 6);
        weekEnd.setHours(23, 59, 59, 999);
        start = weekStart.toISOString();
        end = weekEnd.toISOString();
      }

      const [sResult, bResult, pResult] = await Promise.all([
        querySQL(
          `SELECT s.*, p.name as patient_name
           FROM sessions s
           JOIN patients p ON s.patient_id = p.id
           WHERE s.start_time BETWEEN ? AND ?
           AND s.deleted_at IS NULL
           AND (s.type IS NULL OR s.type = 'session')`,
          [start, end]
        ),
        querySQL(
          `SELECT b.*, p.name as patient_name
           FROM billing_reminders b
           JOIN patients p ON b.patient_id = p.id
           WHERE b.due_date BETWEEN ? AND ?
           AND b.deleted_at IS NULL`,
          [start, end]
        ),
        querySQL("SELECT id, name, session_value FROM patients WHERE status = 'active' AND deleted_at IS NULL ORDER BY name ASC")
      ]);

      const freshSessions = sResult || [];
      const freshBillings = bResult || [];
      const freshPatients = pResult || [];

      setSessions(freshSessions);
      setBillings(freshBillings);
      setPatients(freshPatients);

      // Armazena no cache de períodos visitados
      setCalendarCache(cacheKey, {
        sessions: freshSessions,
        billings: freshBillings,
        patients: freshPatients
      });
    } catch (err) {
      console.error('Error fetching calendar data:', err);
    } finally {
      if (!silent) setIsLoading(false);
      isRefreshing.current = false;
    }
  };

  useEffect(() => {
    const key = getCalendarCacheKey(viewMode, currentDate);
    const cached = getCalendarCache(key);
    if (cached) {
      setSessions(cached.sessions);
      setBillings(cached.billings);
      if (cached.patients?.length) setPatients(cached.patients);
    }

    fetchData();

    let unsubscribe: (() => void) | null = null;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    if (window.electronAPI?.onRefreshData) {
      unsubscribe = window.electronAPI.onRefreshData(() => {
        invalidateCalendarCache();
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => fetchData(true, true), 300);
      });
    }

    return () => {
      if (unsubscribe) unsubscribe();
      if (debounceTimer) clearTimeout(debounceTimer);
    };
  }, [currentDate, viewMode]);

  useEffect(() => {
    const tick = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    if (intent === 'new-session') {
      openNewSession(getLocalDateString(new Date()));
      onIntentHandled?.();
    } else if (intent === 'new-billing') {
      setShowBillingModal(true);
      onIntentHandled?.();
    }
  }, [intent]);

  const refreshAll = () => {
    invalidateCalendarCache();
    fetchData(true, true);
    window.dispatchEvent(new Event('data-changed'));
  };

  const openNewSession = (date: string) => {
    setNewSession(s => ({ ...s, date, time: s.time || '09:00' }));
    setShowAddModal(true);
  };

  const handlePatientChange = (id: string) => {
    const patient = patients.find(p => p.id === id);
    setNewSession({
      ...newSession,
      patient_id: id,
      payment_value: patient ? moneyInput(patient.session_value) : ''
    });
  };

  const handleAddSession = async (e: React.FormEvent) => {
    e.preventDefault();
    const startDateTime = `${newSession.date}T${newSession.time}:00`;
    const recurringId = newSession.recurrence !== 'none' ? crypto.randomUUID() : null;
    const value = parseMoney(newSession.payment_value);
    const patientName = patients.find(p => p.id === newSession.patient_id)?.name || '';

    try {
      await execSQL(
        'INSERT INTO sessions (id, patient_id, start_time, status, payment_value, recurring_id, recurrence_period, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [crypto.randomUUID(), newSession.patient_id, new Date(startDateTime).toISOString(), 'scheduled', value, recurringId, newSession.recurrence !== 'none' ? newSession.recurrence : null, newSession.notes]
      );

      if (newSession.recurrence !== 'none') {
        // Gatilha sincronização no backend para preencher os próximos meses
        await window.electronAPI?.syncRecurringSessions?.();
      }

      // Sincroniza faturamento para atualizar os valores de "Acerto" no calendário
      await window.electronAPI?.syncBillingReminders?.({ patientId: newSession.patient_id });

      setShowAddModal(false);
      setSelectedDay(newSession.date);
      setNewSession({ patient_id: '', date: '', time: '', recurrence: 'none', payment_value: '', notes: '' });
      refreshAll();
      showToast(newSession.recurrence !== 'none' ? `Sessões de ${firstName(patientName)} agendadas` : `Sessão de ${firstName(patientName)} agendada`);
    } catch (err) {
      console.error('Error adding session:', err);
      showToast('Não foi possível criar o agendamento.', { type: 'error' });
    }
  };

  const handleAddBillingReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const startDateTime = new Date(`${newBilling.date}T09:00:00`);
      const patient = patients.find(p => p.id === newBilling.patient_id);
      const notes = newBilling.notes || `Acerto Avulso - ${patient?.name || 'N/A'}`;

      await execSQL(
        "INSERT INTO billing_reminders (id, patient_id, due_date, amount, status, notes) VALUES (?, ?, ?, ?, ?, ?)",
        [crypto.randomUUID(), newBilling.patient_id, startDateTime.toISOString(), parseMoney(newBilling.amount), 'pending', notes]
      );

      setShowBillingModal(false);
      setSelectedDay(newBilling.date);
      setNewBilling({ patient_id: '', date: getLocalDateString(new Date()), amount: '', notes: '' });
      refreshAll();
      showToast(`Lembrete de acerto criado${patient ? ` para ${firstName(patient.name)}` : ''}`);
    } catch (err) {
      console.error('Error adding billing reminder:', err);
    }
  };

  const go = (delta: number) => {
    const d = new Date(currentDate);
    if (viewMode === 'month') d.setMonth(d.getMonth() + delta, 1);
    else d.setDate(d.getDate() + 7 * delta);
    const nextKey = getCalendarCacheKey(viewMode, d);
    const cached = getCalendarCache(nextKey);
    if (cached) {
      setSessions(cached.sessions);
      setBillings(cached.billings);
    }
    setCurrentDate(d);
    const todayKey = getLocalDateString(new Date());
    if (viewMode === 'month') {
      setSelectedDay(d.getMonth() === new Date().getMonth() && d.getFullYear() === new Date().getFullYear() ? todayKey : getLocalDateString(d));
    } else {
      const ws = new Date(d); ws.setDate(ws.getDate() - ws.getDay());
      setSelectedDay(getLocalDateString(ws));
    }
  };

  const goToday = () => {
    setCurrentDate(new Date());
    setSelectedDay(getLocalDateString(new Date()));
  };

  const switchView = (mode: 'month' | 'week') => {
    const nextKey = getCalendarCacheKey(mode, currentDate);
    const cached = getCalendarCache(nextKey);
    if (cached) {
      setSessions(cached.sessions);
      setBillings(cached.billings);
    }
    if (mode === 'week' && selectedDay) setCurrentDate(new Date(selectedDay + 'T12:00:00'));
    setViewMode(mode);
  };

  // Agrupa sessões e acertos por dia
  const byDay = useMemo(() => {
    const map: Record<string, { sessions: Row[]; billings: Row[] }> = {};
    const ensure = (k: string) => (map[k] = map[k] || { sessions: [], billings: [] });
    if (filterType !== 'billings') {
      sessions.forEach(s => ensure(getLocalDateString(new Date(s.start_time))).sessions.push(s));
    }
    if (filterType !== 'sessions') {
      billings.forEach(b => ensure(getLocalDateString(new Date(b.due_date))).billings.push(b));
    }
    Object.values(map).forEach(v => v.sessions.sort((a, b) => a.start_time.localeCompare(b.start_time)));
    return map;
  }, [sessions, billings, filterType]);

  const todayKey = getLocalDateString(now);

  const monthDays = useMemo(() => {
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    const firstDayOfMonth = new Date(year, month, 1).getDay();
    const startDate = new Date(year, month, 1);
    startDate.setDate(startDate.getDate() - firstDayOfMonth);
    const lastDayOfMonth = new Date(year, month + 1, 0);
    const totalDays = firstDayOfMonth + lastDayOfMonth.getDate() + (6 - lastDayOfMonth.getDay());
    return Array.from({ length: totalDays }, (_, i) => {
      const d = new Date(startDate);
      d.setDate(startDate.getDate() + i);
      return d;
    });
  }, [currentDate]);

  const weekDays = useMemo(() => {
    const d = new Date(currentDate);
    const start = new Date(d.setDate(d.getDate() - d.getDay()));
    return Array.from({ length: 7 }, (_, i) => {
      const x = new Date(start);
      x.setDate(start.getDate() + i);
      return x;
    });
  }, [currentDate]);

  const title = viewMode === 'month'
    ? (() => {
      const s = currentDate.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
      return s.charAt(0).toUpperCase() + s.slice(1);
    })()
    : `${weekDays[0].toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' })} – ${weekDays[6].toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' })}`.replace(/\./g, '');

  const pill = (s: Row) => {
    const st = statusKey(s.status);
    const paid = s.payment_status === 'paid';
    return (
      <button
        key={s.id}
        type="button"
        className={`pill ${st}`}
        onClick={() => setSelectedSession(s)}
        title={`${timeOf(s.start_time)} · ${s.patient_name} · ${STATUS_LABEL[st]} · ${paid ? 'pago' : 'pendente'}`}
        aria-label={`${timeOf(s.start_time)}, ${s.patient_name}, ${STATUS_LABEL[st]}, ${paid ? 'pago' : 'pendente'}`}
      >
        <span className="pill-t">{compactTime(s.start_time)}</span>
        <span className="pill-n">{shortName(s.patient_name)}</span>
        <span className={`pill-c ${paid ? 'paid' : ''}`} aria-hidden="true">$</span>
      </button>
    );
  };

  const billPill = (b: Row) => (
    <button
      key={`b-${b.id}`}
      type="button"
      className="pill billing"
      onClick={() => setSelectedBilling(b)}
      title={`Acerto · ${b.patient_name} · ${brl(b.amount)} · ${b.status === 'paid' ? 'pago' : 'pendente'}`}
      aria-label={`Acerto de ${b.patient_name}, ${b.status === 'paid' ? 'pago' : 'pendente'}`}
    >
      <span className="pill-t">Acerto</span>
      <span className="pill-n">{shortName(b.patient_name)}</span>
      <span className={`pill-c ${b.status === 'paid' ? 'paid' : ''}`} aria-hidden="true">$</span>
    </button>
  );

  const selDate = new Date(selectedDay + 'T12:00:00');
  const selHoliday = isHoliday(selectedDay);
  const selItems = byDay[selectedDay] || { sessions: [], billings: [] };
  const selTitle = (() => {
    const s = selDate.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  })();

  const recurrencePreview = (() => {
    if (!newSession.date) return 'Escolha uma data para ver como a recorrência fica.';
    const d = new Date(`${newSession.date}T12:00:00`);
    const wd = d.toLocaleDateString('pt-BR', { weekday: 'long' });
    const at = newSession.time ? ` às ${newSession.time}` : '';
    switch (newSession.recurrence) {
      case 'weekly': return `Toda ${wd}${at}. As próximas sessões entram na agenda automaticamente.`;
      case 'biweekly': return `A cada 15 dias, ${wd}${at}.`;
      case 'monthly': return `Todo mês no dia ${d.getDate()}${at}.`;
      default: return `Sessão única: ${d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}${at}.`;
    }
  })();

  const newSessionHoliday = newSession.date ? isHoliday(newSession.date) : null;
  const nowTop = ((now.getHours() + now.getMinutes() / 60) - FIRST_HOUR) * HOUR_PX;

  return (
    <div>
      {isLoading && <div className="loadbar" role="progressbar" aria-label="Carregando agenda" />}

      <header className="ph">
        <div className="col gap-8">
          <p className="t-eyebrow rise">Agenda</p>
          <h1 className="t-hero rise d1">{title}</h1>
        </div>
        <div className="ph-actions rise d2">
          <button type="button" className="btn-quiet" onClick={() => setShowBillingModal(true)}>
            <CircleDollarSign size={18} /> Lembrete de acerto
          </button>
          <button type="button" className="btn-primary" onClick={() => openNewSession(selectedDay)}>
            <CalendarPlus size={18} /> Novo agendamento
          </button>
        </div>
      </header>

      <div className="cal-bar rise d2">
        <div className="row gap-8">
          <button type="button" className="icon-btn" aria-label="Período anterior" onClick={() => go(-1)}><ChevronLeft size={20} /></button>
          <button type="button" className="icon-btn" aria-label="Próximo período" onClick={() => go(1)}><ChevronRight size={20} /></button>
          <button type="button" className="btn-ghost" onClick={goToday}>Hoje</button>
        </div>
        <span className="sp" />
        <div className="seg" role="group" aria-label="Visualização">
          <button type="button" aria-pressed={viewMode === 'month'} onClick={() => switchView('month')}>Mês</button>
          <button type="button" aria-pressed={viewMode === 'week'} onClick={() => switchView('week')}>Semana</button>
        </div>
        <div className="seg" role="group" aria-label="Mostrar">
          <button type="button" aria-pressed={filterType === 'all'} onClick={() => setFilterType('all')}>Tudo</button>
          <button type="button" aria-pressed={filterType === 'sessions'} onClick={() => setFilterType('sessions')}>Sessões</button>
          <button type="button" aria-pressed={filterType === 'billings'} onClick={() => setFilterType('billings')}>Acertos</button>
        </div>
      </div>

      <div className="legend rise d3" aria-label="Legenda">
        <span><i />Agendada</span><span><i className="completed" />Realizada</span><span><i className="missed" />Falta</span>
        <span><i className="cancelled" />Cancelada</span><span><i className="billing" />Acerto</span><span><i className="hol" />Feriado</span>
        <span><span className="coin paid" style={{ width: 18, height: 18, fontSize: 10 }}>$</span>pago / pendente</span>
      </div>

      <div className="cal-wrap">
        <div>
          {viewMode === 'month' ? (
            <div className="card month-card rise d3">
              <div className="month">
                {WEEKDAYS.map(d => <div key={d} className="dow">{d}</div>)}
                {monthDays.map(d => {
                  const key = getLocalDateString(d);
                  const items = byDay[key] || { sessions: [], billings: [] };
                  const all = [...items.billings.map(billPill), ...items.sessions.map(pill)];
                  const holiday = isHoliday(key);
                  const isOut = d.getMonth() !== currentDate.getMonth();
                  const dots = [...items.billings.map(() => 'billing'), ...items.sessions.map(s => statusKey(s.status))].slice(0, 5);
                  // Mostra até DAY_LIMIT itens; o resto aparece no próprio dia ao clicar em "+N mais".
                  // ("+1 mais" ocuparia o mesmo espaço que o item, então nesse caso mostra tudo.)
                  const overflow = all.length > DAY_LIMIT + 1;
                  const open = !overflow || expandedDays.includes(key);
                  return (
                    <div key={key} className={`day ${isOut ? 'out' : ''} ${key === todayKey ? 'today' : ''} ${key === selectedDay ? 'sel' : ''} ${holiday ? 'is-hol' : ''}`}>
                      <div className="day-top">
                        <button
                          type="button"
                          className="day-n"
                          onClick={() => setSelectedDay(key)}
                          aria-pressed={key === selectedDay}
                          aria-label={`${d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}${all.length ? `, ${all.length} itens` : ''}`}
                        >
                          {d.getDate()}
                        </button>
                        {holiday && <span className="day-hol" title={`Feriado ${HOLIDAY_LABEL[holiday.type]}: ${holiday.name}`}>{holiday.name}</span>}
                        <button type="button" className="day-add" aria-label={`Agendar em ${d.toLocaleDateString('pt-BR')}`} onClick={() => openNewSession(key)}><Plus size={16} /></button>
                      </div>
                      <div className="day-items">
                        {open ? all : all.slice(0, DAY_LIMIT)}
                        {overflow && (
                          <button type="button" className="more" aria-expanded={open} onClick={() => toggleDay(key)}>
                            {open ? 'mostrar menos' : `+${all.length - DAY_LIMIT} mais`}
                          </button>
                        )}
                      </div>
                      <span className="day-dots" aria-hidden="true">{dots.map((c, i) => <i key={i} className={c} />)}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="card week-card rise">
              <div className="week-scroll">
                <div className="week">
                  <div className="wk-head">
                    <span />
                    {weekDays.map(d => {
                      const key = getLocalDateString(d);
                      const holiday = isHoliday(key);
                      const items = byDay[key] || { sessions: [], billings: [] };
                      return (
                        <button key={key} type="button" className={`wk-h ${key === todayKey ? 'today' : ''} ${key === selectedDay ? 'sel' : ''}`} onClick={() => setSelectedDay(key)}>
                          <span>{WEEKDAYS[d.getDay()]}</span>
                          <b>{d.getDate()}</b>
                          {holiday && <span className="wk-tag hol" title={holiday.name}>{holiday.name}</span>}
                          {items.billings.map(b => <span key={b.id} className="wk-tag">Acerto · {firstName(b.patient_name)}</span>)}
                        </button>
                      );
                    })}
                  </div>
                  <div className="wk-body">
                    <div className="wk-hours" aria-hidden="true">
                      {Array.from({ length: LAST_HOUR - FIRST_HOUR }, (_, i) => (
                        <span key={i} style={{ top: i * HOUR_PX }}>{String(FIRST_HOUR + i).padStart(2, '0')}:00</span>
                      ))}
                    </div>
                    {weekDays.map(d => {
                      const key = getLocalDateString(d);
                      const items = byDay[key] || { sessions: [], billings: [] };
                      return (
                        <div key={key} className={`wk-col ${key === todayKey ? 'today' : ''}`}>
                          {items.sessions.map(s => {
                            const t = new Date(s.start_time);
                            const hours = t.getHours() + t.getMinutes() / 60;
                            const top = Math.min(Math.max(0, (hours - FIRST_HOUR) * HOUR_PX), (LAST_HOUR - FIRST_HOUR) * HOUR_PX - 47);
                            const st = statusKey(s.status);
                            return (
                              <button key={s.id} type="button" className={`wk-ev ${st}`} style={{ top, height: 47 }} onClick={() => setSelectedSession(s)} aria-label={`${timeOf(s.start_time)}, ${s.patient_name}, ${STATUS_LABEL[st]}`}>
                                <b>{timeOf(s.start_time)}</b>
                                <span>{s.patient_name}</span>
                              </button>
                            );
                          })}
                          {key === todayKey && nowTop >= 0 && nowTop <= (LAST_HOUR - FIRST_HOUR) * HOUR_PX && <div className="wk-now" style={{ top: nowTop }} />}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* No celular o mês mostra só pontinhos: a lista do dia tocado fica abaixo do calendário. */}
        <section className="card day-panel rise d4" aria-labelledby="dp-h">
          <div className="dp-h">
            <div>
              <p className="t-eyebrow">{selectedDay === todayKey ? 'Hoje' : 'Dia selecionado'}</p>
              <h2 className="t-h2" id="dp-h" style={{ marginTop: 4 }}>{selTitle}</h2>
            </div>
            <button type="button" className="icon-btn" aria-label="Agendar neste dia" onClick={() => openNewSession(selectedDay)}><Plus size={20} /></button>
          </div>
          {selHoliday && (
            <p className="tip" style={{ marginBottom: 10 }}><Flag size={16} /><span>{selHoliday.name} · feriado {HOLIDAY_LABEL[selHoliday.type]}</span></p>
          )}
          {selItems.sessions.length + selItems.billings.length === 0 ? (
            <div className="empty" style={{ padding: '24px 8px' }}>
              <Logo variant="bare" size={52} />
              <p>Nada marcado neste dia.</p>
              <button type="button" className="btn-ghost" onClick={() => openNewSession(selectedDay)}>Agendar neste dia</button>
            </div>
          ) : (
            <div className="dp-list">
              {selItems.billings.map(b => (
                <button key={b.id} type="button" className="dp-item" onClick={() => setSelectedBilling(b)}>
                  <span className="dp-t">Acerto</span>
                  <Avatar name={b.patient_name} size="sm" />
                  <span className="grow">
                    <span className="strong ellipsis" style={{ display: 'block' }}>{b.patient_name}</span>
                    <span className="dp-meta">
                      <span className={`chip ${b.status === 'paid' ? 'p-paid' : 'p-pending'}`}>{b.status === 'paid' ? 'Pago' : 'Pendente'}</span>
                      <span className="t-xs t-muted num">{brl(b.amount)}</span>
                    </span>
                  </span>
                </button>
              ))}
              {selItems.sessions.map(s => {
                const st = statusKey(s.status);
                const paid = s.payment_status === 'paid';
                return (
                  <button key={s.id} type="button" className="dp-item" onClick={() => setSelectedSession(s)}>
                    <span className="dp-t">{timeOf(s.start_time)}</span>
                    <Avatar name={s.patient_name} size="sm" />
                    <span className="grow">
                      <span className="strong ellipsis" style={{ display: 'block' }}>{s.patient_name}</span>
                      <span className="dp-meta">
                        <span className={`chip s-${st}`}>{STATUS_LABEL[st]}</span>
                        <span className="t-xs t-muted num">{brl(s.payment_value)}</span>
                      </span>
                    </span>
                    <span className={`coin ${paid ? 'paid' : 'pending'}`} aria-label={paid ? 'Pago' : 'Pendente'}>$</span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {showAddModal && (
        <Drawer
          id="na-h"
          eyebrow="Agenda"
          title="Novo agendamento"
          onClose={() => setShowAddModal(false)}
          onSubmit={handleAddSession}
          footer={
            <>
              <button type="button" className="btn-quiet" onClick={() => setShowAddModal(false)}>Cancelar</button>
              <button type="submit" className="btn-primary">Criar agendamento</button>
            </>
          }
        >
          <div className="field">
            <label className="lbl" htmlFor="na-patient">Paciente</label>
            <select id="na-patient" value={newSession.patient_id} onChange={e => handlePatientChange(e.target.value)} required>
              <option value="">Selecione…</option>
              {patients.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="form-grid">
            <div className="field">
              <label className="lbl" htmlFor="na-date">Data</label>
              <input id="na-date" type="date" value={newSession.date} onChange={e => setNewSession({ ...newSession, date: e.target.value })} required />
            </div>
            <div className="field">
              <label className="lbl" htmlFor="na-time">Horário</label>
              <input id="na-time" type="time" value={newSession.time} onChange={e => setNewSession({ ...newSession, time: e.target.value })} required />
            </div>
            <div className="field full">
              <label className="lbl" htmlFor="na-value">Valor da sessão (R$)</label>
              <input id="na-value" type="text" inputMode="decimal" className="num" value={newSession.payment_value} onChange={e => setNewSession({ ...newSession, payment_value: e.target.value })} placeholder="0,00" />
            </div>
          </div>
          {newSessionHoliday && (
            <p className="tip pop-in"><Flag size={16} /><span><b>Atenção:</b> esta data é feriado {HOLIDAY_LABEL[newSessionHoliday.type]}: <b>{newSessionHoliday.name}</b>.</span></p>
          )}
          <div className="field">
            <span className="lbl">Recorrência</span>
            <div className="choices">
              {Object.entries(RECURRENCE_LABEL).map(([key, label]) => (
                <button key={key} type="button" className="choice" aria-pressed={newSession.recurrence === key} onClick={() => setNewSession({ ...newSession, recurrence: key })}>{label}</button>
              ))}
            </div>
            <p className="rec-prev" key={newSession.recurrence + newSession.date}><Repeat size={16} />{recurrencePreview}</p>
          </div>
          <div className="field">
            <label className="lbl" htmlFor="na-notes">Observações iniciais</label>
            <textarea id="na-notes" value={newSession.notes} onChange={e => setNewSession({ ...newSession, notes: e.target.value })} placeholder="Ex: primeira consulta, demanda específica…" style={{ minHeight: 84 }} />
          </div>
        </Drawer>
      )}

      {showBillingModal && (
        <Dialog labelledBy="nb-h" onClose={() => setShowBillingModal(false)}>
          <form className="col gap-16" onSubmit={handleAddBillingReminder}>
            <div className="row between" style={{ alignItems: 'flex-start' }}>
              <div className="row">
                <span className="av s-billing"><CircleDollarSign size={22} /></span>
                <div>
                  <h2 className="t-h2" id="nb-h">Novo lembrete de acerto</h2>
                  <p className="t-sm t-muted">Uma cobrança avulsa que aparece na agenda e no Início.</p>
                </div>
              </div>
              <CloseButton onClick={() => setShowBillingModal(false)} />
            </div>
            <div className="field">
              <label className="lbl" htmlFor="nb-patient">Paciente</label>
              <select id="nb-patient" value={newBilling.patient_id} onChange={e => setNewBilling({ ...newBilling, patient_id: e.target.value })} required>
                <option value="">Selecione…</option>
                {patients.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div className="form-grid">
              <div className="field">
                <label className="lbl" htmlFor="nb-date">Data do acerto</label>
                <input id="nb-date" type="date" value={newBilling.date} onChange={e => setNewBilling({ ...newBilling, date: e.target.value })} required />
              </div>
              <div className="field">
                <label className="lbl" htmlFor="nb-amount">Valor (R$)</label>
                <input id="nb-amount" type="text" inputMode="decimal" className="num" value={newBilling.amount} onChange={e => setNewBilling({ ...newBilling, amount: e.target.value })} placeholder="0,00" />
              </div>
            </div>
            <div className="field">
              <label className="lbl" htmlFor="nb-notes">Observação (opcional)</label>
              <textarea id="nb-notes" value={newBilling.notes} onChange={e => setNewBilling({ ...newBilling, notes: e.target.value })} placeholder="Ex: cobrança referente a março, pagamento via PIX…" style={{ minHeight: 76 }} />
            </div>
            <p className="tip brand">Lembretes automáticos podem ser configurados nos dados do paciente, definindo um dia fixo para o acerto mensal.</p>
            <div className="row gap-8" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn-quiet" onClick={() => setShowBillingModal(false)}>Cancelar</button>
              <button type="submit" className="btn-primary">Criar lembrete</button>
            </div>
          </form>
        </Dialog>
      )}

      {selectedSession && (
        <SessionDialog
          key={selectedSession.id}
          session={selectedSession as React.ComponentProps<typeof SessionDialog>['session']}
          onClose={() => setSelectedSession(null)}
          onUpdate={() => {
            invalidateCalendarCache();
            fetchData(true, true);
          }}
          onOpenDetail={onOpenSession}
        />
      )}

      {selectedBilling && (
        <BillingDialog
          key={selectedBilling.id}
          billing={selectedBilling as React.ComponentProps<typeof BillingDialog>['billing']}
          onClose={() => setSelectedBilling(null)}
          onUpdate={() => {
            invalidateCalendarCache();
            fetchData(true, true);
          }}
        />
      )}
      {toast}
    </div>
  );
};

export default CalendarView;
