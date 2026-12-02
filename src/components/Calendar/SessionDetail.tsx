import React, { useState, useEffect, useRef } from 'react';
import { ArrowLeft, Save, CheckCircle, Plus, Maximize2, Minimize2, Printer, ArrowRight, Repeat } from 'lucide-react';
import { querySQL, execSQL } from '../../db/db';
import Avatar from '../ui/Avatar';
import Logo from '../ui/Logo';
import { useToast } from '../ui/Toast';
import { METHOD_LABEL, PAYMENT_LABEL, RECURRENCE_LABEL, STATUS_LABEL, brl, moneyInput, parseMoney, statusKey, paymentKey } from '../../utils/format';
import './calendar.css';
import type { Row } from '../../types/models';

interface SessionDetailProps {
  id: string | null;
  onBack: () => void;
  backLabel?: string;
  onOpenPatient?: (id: string) => void;
}

const PROMPTS = ['Tema central', 'Afeto e humor', 'Intervenções', 'Combinados'];

const SessionDetail: React.FC<SessionDetailProps> = ({ id, onBack, backLabel = 'Voltar', onOpenPatient }) => {
  const [session, setSession] = useState<Row | null>(null);
  const [patient, setPatient] = useState<Row | null>(null);
  const [previous, setPrevious] = useState<Row | null>(null);
  const [ordinal, setOrdinal] = useState<number | null>(null);
  const [notes, setNotes] = useState('');
  const [paymentValue, setPaymentValue] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('pending');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [autosave, setAutosave] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [focus, setFocus] = useState(false);
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const { toast, showToast } = useToast();

  useEffect(() => {
    const fetchData = async () => {
      if (!id) return;
      try {
        const sResult = await querySQL('SELECT * FROM sessions WHERE id = ?', [id]);
        if (sResult && sResult[0]) {
          const s = sResult[0];
          setSession(s);
          setNotes(s.notes || '');
          setPaymentValue(s.payment_value != null ? moneyInput(s.payment_value) : '');
          setPaymentStatus(s.payment_status || 'pending');
          setPaymentMethod(s.payment_method || '');

          const [pResult, prev, count] = await Promise.all([
            querySQL('SELECT * FROM patients WHERE id = ?', [s.patient_id]),
            querySQL(
              "SELECT start_time, notes, status FROM sessions WHERE patient_id = ? AND start_time < ? AND deleted_at IS NULL AND notes IS NOT NULL AND notes != '' ORDER BY start_time DESC LIMIT 1",
              [s.patient_id, s.start_time]
            ),
            querySQL(
              "SELECT COUNT(*) as c FROM sessions WHERE patient_id = ? AND start_time <= ? AND deleted_at IS NULL AND status != 'cancelled' AND (type IS NULL OR type = 'session')",
              [s.patient_id, s.start_time]
            ),
          ]);
          if (pResult && pResult[0]) setPatient(pResult[0]);
          setPrevious(prev?.[0] || null);
          setOrdinal(count?.[0]?.c || null);
        }
      } catch (err) {
        console.error('Error fetching session detail:', err);
      }
    };
    fetchData();
  }, [id]);

  // Modo foco: esconde menu e barra do app enquanto escreve
  useEffect(() => {
    document.body.classList.toggle('focus-mode', focus);
    return () => document.body.classList.remove('focus-mode');
  }, [focus]);

  useEffect(() => () => { if (autosaveTimer.current) clearTimeout(autosaveTimer.current); }, []);

  const scheduleAutosave = (value: string) => {
    if (!id) return;
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    setAutosave('saving');
    autosaveTimer.current = setTimeout(async () => {
      try {
        await execSQL('UPDATE sessions SET notes = ? WHERE id = ?', [value, id]);
        setAutosave('saved');
      } catch (err) {
        console.error('Erro no salvamento automático:', err);
        setAutosave('idle');
      }
    }, 1200);
  };

  const changeNotes = (value: string) => {
    setNotes(value);
    scheduleAutosave(value);
  };

  const insertPrompt = (label: string) => {
    const next = (notes.trim() ? notes.replace(/\s*$/, '') + '\n\n' : '') + `${label}: `;
    changeNotes(next);
    requestAnimationFrame(() => {
      const el = noteRef.current;
      if (el) { el.focus(); el.setSelectionRange(next.length, next.length); }
    });
  };

  const handleSave = async (complete: boolean = false) => {
    if (!id) return;
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    setIsSaving(true);
    try {
      if (!session) return;
    const status = complete ? 'completed' : session.status;
      await execSQL(
        'UPDATE sessions SET notes = ?, payment_value = ?, payment_status = ?, status = ?, payment_method = ? WHERE id = ?',
        [notes, parseMoney(paymentValue), paymentStatus, status, paymentMethod || null, id]
      );
      await window.electronAPI?.syncBillingReminders?.({ patientId: session.patient_id });
      setAutosave('saved');
      showToast(complete ? 'Sessão concluída e prontuário atualizado' : 'Alterações salvas');
      setSession({ ...session, status, payment_status: paymentStatus });
      window.dispatchEvent(new Event('data-changed'));
    } catch (err) {
      console.error('Error saving session:', err);
      showToast('Erro ao salvar a sessão.', { type: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  const changeStatus = async (status: string) => {
    if (!id || !session || status === session.status) return;
    const previousStatus = session.status;
    try {
      await execSQL('UPDATE sessions SET status = ? WHERE id = ?', [status, id]);
      await window.electronAPI?.syncBillingReminders?.({ patientId: session.patient_id });
      setSession({ ...session, status });
      window.dispatchEvent(new Event('data-changed'));
      showToast(`Sessão marcada como ${STATUS_LABEL[status].toLowerCase()}`, {
        onUndo: async () => {
          await execSQL('UPDATE sessions SET status = ? WHERE id = ?', [previousStatus, id]);
          setSession((s: Row | null) => (s ? { ...s, status: previousStatus } : s));
          window.dispatchEvent(new Event('data-changed'));
        },
      });
    } catch (err) {
      console.error('Erro ao alterar status:', err);
    }
  };

  const printReceipt = async () => {
    if (!session || !patient) return;
    const { jsPDF } = await import('jspdf'); // carregado só ao gerar o PDF
    const doc = new jsPDF();
    doc.setFontSize(20);
    doc.setTextColor(15, 81, 53);
    doc.text('RECIBO', 105, 24, { align: 'center' });
    doc.setTextColor(40);
    doc.setFontSize(12);
    const lines = [
      `Recebi de ${patient.payer_name || patient.name} o valor de ${brl(parseMoney(paymentValue))}`,
      `referente à sessão de psicoterapia de ${patient.name},`,
      `realizada em ${new Date(session.start_time).toLocaleString('pt-BR', { dateStyle: 'long', timeStyle: 'short' })}.`,
      paymentMethod ? `Forma de pagamento: ${METHOD_LABEL[paymentMethod] || paymentMethod}.` : '',
    ].filter(Boolean);
    lines.forEach((l, i) => doc.text(l, 20, 48 + i * 9));
    doc.text(`Emitido em ${new Date().toLocaleDateString('pt-BR')}`, 20, 100);
    doc.save(`Recibo_${patient.name.replace(/\s+/g, '_')}_${new Date(session.start_time).toISOString().slice(0, 10)}.pdf`);
    showToast('Recibo gerado em PDF');
  };

  if (!session || !patient) {
    return (
      <div className="empty" style={{ minHeight: 300 }}>
        <Logo variant="bare" size={52} />
        <p>Carregando dados da sessão…</p>
      </div>
    );
  }

  const st = statusKey(session.status);
  const start = new Date(session.start_time);
  const end = new Date(start.getTime() + 50 * 60000);
  const words = notes.trim() ? notes.trim().split(/\s+/).length : 0;
  const pg = paymentKey(paymentStatus);

  return (
    <div>
      <button type="button" className="back" onClick={onBack}><ArrowLeft size={18} /> {backLabel}</button>

      <header className="ses-head rise">
        <Avatar name={patient.name} size="lg" />
        <div className="grow col gap-6">
          <button type="button" className="ses-name" onClick={() => onOpenPatient?.(patient.id)}>{patient.name}</button>
          <p className="t-muted">
            Sessão de psicoterapia · {start.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })} · {start.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}–{end.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
          </p>
          <div className="row wrap gap-8">
            <span key={st} className={`chip s-${st} pop-in`}>{STATUS_LABEL[st]}</span>
            {ordinal && <span className="chip plain">{ordinal}ª sessão</span>}
            {session.recurrence_period && <span className="chip plain"><Repeat size={14} />{RECURRENCE_LABEL[session.recurrence_period]}</span>}
          </div>
        </div>
        <div className="row wrap gap-8">
          <div className="seg" role="group" aria-label="Status da sessão">
            {Object.entries(STATUS_LABEL).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={st === key} onClick={() => changeStatus(key)}>{label}</button>
            ))}
          </div>
          <button type="button" className="btn-ghost" aria-pressed={focus} onClick={() => setFocus(f => !f)}>
            {focus ? <Minimize2 size={18} /> : <Maximize2 size={18} />} {focus ? 'Sair do foco' : 'Modo foco'}
          </button>
        </div>
      </header>

      {st === 'missed' && (
        <p className="tip pop pop-in" style={{ marginBottom: 20 }}>
          <b>Falta identificada.</b>&nbsp;Considere enviar uma mensagem para reagendar e reengajar o paciente.
        </p>
      )}

      <div className="split ses-split">
        <section className="card editor col gap-12 rise d2" aria-labelledby="ev-h">
          <div className="row between wrap">
            <h2 className="t-h2" id="ev-h">Evolução clínica</h2>
            <span className={`save-state ${autosave === 'saving' ? 'saving' : ''}`} role="status">
              <span className="save-dot" />
              {autosave === 'saving' ? 'Salvando…' : autosave === 'saved' ? 'Salvo automaticamente' : 'Salva sozinha enquanto você escreve'}
            </span>
          </div>
          <div className="prompts" aria-label="Inserir tópico">
            {PROMPTS.map(p => (
              <button key={p} type="button" className="prompt" onClick={() => insertPrompt(p)}><Plus size={14} />{p}</button>
            ))}
          </div>
          <label className="sr" htmlFor="evo">Texto da evolução</label>
          <textarea
            id="evo"
            ref={noteRef}
            className="note-area"
            value={notes}
            onChange={e => changeNotes(e.target.value)}
            placeholder="Descreva o que foi trabalhado na sessão, observações relevantes, sentimentos e progresso do paciente…"
          />
          <div className="row between wrap">
            <p className="t-xs t-muted num">{words} {words === 1 ? 'palavra' : 'palavras'} · {notes.length} caracteres</p>
            <div className="row gap-8 wrap">
              <button type="button" className="btn-ghost" onClick={() => handleSave(false)} disabled={isSaving}><Save size={18} /> Salvar</button>
              {st !== 'completed' && (
                <button type="button" className="btn-primary" onClick={() => handleSave(true)} disabled={isSaving}><CheckCircle size={18} /> Concluir sessão</button>
              )}
            </div>
          </div>
        </section>

        <div className="stack ses-aside">
          <section className="card rise d3" aria-labelledby="fin-h">
            <div className="card-h">
              <h2 className="t-h2" id="fin-h">Financeiro</h2>
              <span key={pg} className={`chip p-${pg} pop-in`}>{PAYMENT_LABEL[pg]}</span>
            </div>
            <div className="col gap-16">
              <div className="field">
                <label className="lbl" htmlFor="sd-val">Valor da sessão (R$)</label>
                <input id="sd-val" type="text" inputMode="decimal" className="num input-big" value={paymentValue} onChange={e => setPaymentValue(e.target.value)} />
              </div>
              <div className="field">
                <span className="lbl">Status do pagamento</span>
                <div className="seg full" role="group" aria-label="Status do pagamento">
                  {Object.entries(PAYMENT_LABEL).map(([key, label]) => (
                    <button key={key} type="button" aria-pressed={pg === key} onClick={() => setPaymentStatus(key)}>{label}</button>
                  ))}
                </div>
              </div>
              <div className="field">
                <span className="lbl">Meio de pagamento</span>
                <div className="choices">
                  {Object.entries(METHOD_LABEL).map(([key, label]) => (
                    <button key={key} type="button" className="choice" aria-pressed={paymentMethod === key} onClick={() => setPaymentMethod(paymentMethod === key ? '' : key)}>{label}</button>
                  ))}
                </div>
              </div>
              <div className="row gap-8 wrap">
                <button type="button" className="btn-primary" onClick={() => handleSave(false)} disabled={isSaving}><Save size={18} /> Salvar financeiro</button>
                <button type="button" className="btn-ghost" onClick={printReceipt}><Printer size={18} /> Recibo (PDF)</button>
              </div>
            </div>
          </section>

          <section className="card rise d4" aria-labelledby="ult-h">
            <div className="card-h">
              <div>
                <p className="t-eyebrow">Última anotação</p>
                <h2 className="t-h3" id="ult-h" style={{ marginTop: 4 }}>
                  {previous ? new Date(previous.start_time).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }) : 'Primeiro registro'}
                </h2>
              </div>
              {previous && <span className={`chip s-${statusKey(previous.status)}`}>{STATUS_LABEL[statusKey(previous.status)]}</span>}
            </div>
            <p className="soft-box pre t-sm" style={{ lineHeight: 1.6, color: 'var(--ink-2)' }}>
              {previous ? previous.notes : 'Ainda não há anotações de sessões anteriores deste paciente.'}
            </p>
            {onOpenPatient && (
              <button type="button" className="link" style={{ marginTop: 6 }} onClick={() => onOpenPatient(patient.id)}>
                Abrir prontuário completo <ArrowRight size={16} />
              </button>
            )}
          </section>

          <section className="card tip brand rise d5" style={{ boxShadow: 'none' }}>
            <Logo variant="bare" size={34} />
            <div className="col gap-4">
              <p className="t-eyebrow" style={{ color: 'inherit' }}>Dica clínica</p>
              <p>As anotações desta tela vão para o prontuário do paciente. Use este espaço para rascunhos durante ou logo após o atendimento.</p>
            </div>
          </section>
        </div>
      </div>
      {toast}
    </div>
  );
};

export default SessionDetail;
