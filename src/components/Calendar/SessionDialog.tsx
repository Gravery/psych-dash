import React, { useState, useEffect } from 'react';
import { Trash2, Save, Repeat, AlertTriangle, ArrowRight, Flag, Lightbulb, MessageCircle } from 'lucide-react';
import { execSQL, querySQL } from '../../db/db';
import { useHolidays } from '../../hooks/useHolidays';
import Avatar from '../ui/Avatar';
import { Dialog, CloseButton } from '../ui/Overlay';
import { HOLIDAY_LABEL, METHOD_LABEL, PAYMENT_LABEL, RECURRENCE_LABEL, parseMoney, moneyInput, firstName } from '../../utils/format';
import { normalizePhone } from '../../utils/whatsapp';
import { sendConfirmation, sentLabel } from '../../utils/confirmations';

interface Session {
  id: string;
  patient_id: string;
  patient_name: string;
  start_time: string;
  status: string;
  payment_status: string;
  payment_value: number;
  payment_method?: string;
  notes?: string;
  confirmed: boolean;
  confirmation_sent_at?: string | null;
  recurring_id?: string;
  recurrence_period?: string;
}

interface SessionDialogProps {
  session: Session;
  onClose: () => void;
  onUpdate: () => void;
  onOpenDetail?: (id: string) => void;
}

const STATUS_CHOICES: [string, string][] = [
  ['scheduled', 'Agendada'],
  ['completed', 'Realizada'],
  ['missed', 'Falta do paciente'],
  ['cancelled', 'Cancelada pelo paciente'],
];

const SessionDialog: React.FC<SessionDialogProps> = ({ session, onClose, onUpdate, onOpenDetail }) => {
  const [editedSession, setEditedSession] = useState({ ...session });
  const [displayPrice, setDisplayPrice] = useState(session.payment_value != null ? moneyInput(session.payment_value) : '');
  const [isSaving, setIsSaving] = useState(false);
  const notesRef = React.useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (notesRef.current) {
      notesRef.current.focus({ preventScroll: true });
    }
  }, []);
  const [patientBilling, setPatientBilling] = useState<{ payer_name: string; billing_cycle: string } | null>(null);
  const [phone, setPhone] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState<string | null>(session.confirmation_sent_at || null);
  const [waNote, setWaNote] = useState<string | null>(null);

  useEffect(() => {
    const fetchBilling = async () => {
      try {
        const result = await querySQL<{ payer_name: string; billing_cycle: string; phone: string | null }>('SELECT payer_name, billing_cycle, phone FROM patients WHERE id = ?', [session.patient_id]);
        if (result && result[0]) {
          setPatientBilling(result[0]);
          setPhone(normalizePhone(result[0].phone));
        }
      } catch (err) {
        console.warn('Dados de cobrança indisponíveis:', err);
      }
    };
    fetchBilling();
  }, [session.patient_id]);

  useEffect(() => {
    setEditedSession({ ...session });
    setDisplayPrice(session.payment_value != null ? moneyInput(session.payment_value) : '');
  }, [session.id]);

  const [showConfirmDelete, setShowConfirmDelete] = useState<{ isSeries: boolean } | null>(null);
  const [showHolidaySaveConfirm, setShowHolidaySaveConfirm] = useState(false);

  const sessionDateStr = editedSession.start_time ? editedSession.start_time.slice(0, 10) : '';
  const sessionYear = sessionDateStr ? new Date(editedSession.start_time).getFullYear() : new Date().getFullYear();
  const { isHoliday } = useHolidays(sessionYear);
  const currentHoliday = sessionDateStr ? isHoliday(sessionDateStr) : undefined;

  const executeSave = async () => {
    setShowHolidaySaveConfirm(false);
    setIsSaving(true);
    try {
      const finalRecurringId = editedSession.recurrence_period && !session.recurring_id
        ? crypto.randomUUID()
        : session.recurring_id;

      await execSQL(
        `UPDATE sessions SET
          status = ?,
          payment_status = ?,
          payment_value = ?,
          payment_method = ?,
          notes = ?,
          confirmed = ?,
          start_time = ?,
          recurrence_period = ?,
          recurring_id = ?
        WHERE id = ?`,
        [
          editedSession.status,
          editedSession.payment_status,
          parseMoney(displayPrice),
          editedSession.payment_method || null,
          editedSession.notes || null,
          editedSession.confirmed ? 1 : 0,
          editedSession.start_time,
          editedSession.recurrence_period || null,
          finalRecurringId || null,
          session.id
        ]
      );

      if (finalRecurringId || editedSession.recurrence_period) {
        // Sempre sincroniza para garantir que o horizonte de 2 meses esteja preenchido
        await window.electronAPI?.syncRecurringSessions?.();
      }

      // Sincroniza faturamento para atualizar os valores de "Acerto" no calendário
      await window.electronAPI?.syncBillingReminders?.({ patientId: session.patient_id });

      window.dispatchEvent(new Event('data-changed'));
      onUpdate();
      onClose();
    } catch (err) {
      console.error('Error saving session:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSave = () => {
    if (currentHoliday && !showHolidaySaveConfirm) {
      setShowHolidaySaveConfirm(true);
      return;
    }
    executeSave();
  };

  const handleDelete = async (isSeries: boolean) => {
    setShowConfirmDelete(null);
    setIsSaving(true);
    try {
      if (isSeries) {
        // Para a recorrência e deleta sessões futuras
        await execSQL(
          `UPDATE sessions
            SET recurrence_period = NULL
            WHERE (recurring_id = ? OR id = ?)`,
          [session.recurring_id, session.recurring_id]
        );

        await execSQL(
          `UPDATE sessions
            SET deleted_at = CURRENT_TIMESTAMP
            WHERE (recurring_id = ? OR id = ?)
            AND status = 'scheduled'
            AND start_time >= ?`,
          [session.recurring_id, session.recurring_id, session.start_time]
        );
      } else {
        await execSQL('UPDATE sessions SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?', [session.id]);
      }

      // Sincroniza faturamento para atualizar os valores de "Acerto" no calendário
      await window.electronAPI?.syncBillingReminders?.({ patientId: session.patient_id });

      window.dispatchEvent(new Event('data-changed'));
      onUpdate();
      onClose();
    } catch (err) {
      console.error('Error deleting session:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const sendWhatsApp = async () => {
    try {
      const res = await sendConfirmation(session);
      if (res === 'opened') {
        setSentAt(new Date().toISOString());
        setWaNote(`Mensagem aberta no WhatsApp. Quando ${firstName(session.patient_name)} responder, marque "Confirmou" e salve.`);
      }
    } catch (err) {
      console.error('Erro ao abrir o WhatsApp:', err);
      setWaNote('Não foi possível abrir o WhatsApp.');
    }
  };

  const start = new Date(editedSession.start_time);
  const when = start.toLocaleString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const localValue = editedSession.start_time
    ? new Date(start.getTime() - start.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
    : '';

  return (
    <Dialog wide labelledBy="sd-h" onClose={onClose}>
      {showConfirmDelete && (
        <div className="dialog-cover">
          <span className="av lg h1"><Trash2 size={30} /></span>
          <h3 className="t-h2">{showConfirmDelete.isSeries ? 'Excluir a série?' : 'Excluir sessão?'}</h3>
          <p className="t-muted" style={{ maxWidth: 360 }}>
            {showConfirmDelete.isSeries ? 'Todos os agendamentos futuros desta série serão excluídos.' : 'Esta ação não pode ser desfeita.'}
          </p>
          <div className="row gap-8" style={{ width: '100%', maxWidth: 320 }}>
            <button type="button" className="btn-ghost" style={{ flex: 1 }} onClick={() => setShowConfirmDelete(null)}>Voltar</button>
            <button type="button" className="btn-danger" style={{ flex: 1 }} onClick={() => handleDelete(showConfirmDelete.isSeries)}>Confirmar</button>
          </div>
        </div>
      )}
      {showHolidaySaveConfirm && currentHoliday && (
        <div className="dialog-cover">
          <span className="av lg h3"><Flag size={30} /></span>
          <h3 className="t-h2">Agendamento em feriado</h3>
          <p className="t-muted" style={{ maxWidth: 380 }}>
            Esta data coincide com um feriado {HOLIDAY_LABEL[currentHoliday.type]}: <b style={{ color: 'var(--ink)' }}>{currentHoliday.name}</b>. Deseja manter a sessão nesta data?
          </p>
          <div className="row gap-8" style={{ width: '100%', maxWidth: 340 }}>
            <button type="button" className="btn-ghost" style={{ flex: 1 }} onClick={() => setShowHolidaySaveConfirm(false)}>Voltar e ajustar</button>
            <button type="button" className="btn-primary" style={{ flex: 1 }} onClick={executeSave}>Sim, salvar</button>
          </div>
        </div>
      )}

      <div className="row between" style={{ alignItems: 'flex-start' }}>
        <div className="row">
          <Avatar name={session.patient_name} />
          <div>
            <h2 className="t-h2" id="sd-h">{session.patient_name}</h2>
            <p className="t-sm t-muted">
              {when}
              {editedSession.recurrence_period ? ` · ${RECURRENCE_LABEL[editedSession.recurrence_period]?.toLowerCase()}` : ''}
            </p>
          </div>
        </div>
        <CloseButton onClick={onClose} />
      </div>

      {currentHoliday && (
        <p className="tip"><Flag size={16} /><span><b>Feriado {HOLIDAY_LABEL[currentHoliday.type]}:</b> {currentHoliday.name}. Esta sessão está marcada para um dia de feriado.</span></p>
      )}

      {(editedSession.status || 'scheduled') === 'scheduled' && (
        <div className="cf-box">
          <div className="grow" style={{ minWidth: 0 }}>
            <p className="strong">Confirmação</p>
            <p className="desc">
              {editedSession.confirmed
                ? 'Paciente confirmou a presença.'
                : !phone ? 'Sem celular no cadastro do paciente.'
                : sentAt ? `Mensagem ${sentLabel(sentAt)}.` : 'Mensagem ainda não enviada.'}
            </p>
          </div>
          {phone && !editedSession.confirmed && (
            <button type="button" className="btn-ghost btn-sm" onClick={sendWhatsApp}>
              <MessageCircle size={16} /> {sentAt ? 'Reenviar' : 'WhatsApp'}
            </button>
          )}
          <button type="button" className="choice" aria-pressed={!!editedSession.confirmed} onClick={() => setEditedSession({ ...editedSession, confirmed: !editedSession.confirmed })}>
            Confirmou
          </button>
        </div>
      )}
      {waNote && <p className="tip brand pop-in" role="status"><MessageCircle size={16} /><span>{waNote}</span></p>}

      <div className="field">
        <span className="lbl">Status da sessão</span>
        <div className="choices">
          {STATUS_CHOICES.map(([key, label]) => (
            <button key={key} type="button" className="choice" aria-pressed={(editedSession.status || 'scheduled') === key} onClick={() => setEditedSession({ ...editedSession, status: key })}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {editedSession.status === 'cancelled' && (
        <p className="tip sky pop-in"><Lightbulb size={16} /><span><b>Dica de assiduidade:</b> considere reagendar o paciente para outra data nesta mesma semana.</span></p>
      )}
      {editedSession.status === 'missed' && (
        <p className="tip pop pop-in"><AlertTriangle size={16} /><span><b>Falta identificada:</b> considere enviar uma mensagem para reagendar e reengajar o paciente.</span></p>
      )}

      <div className="form-grid">
        <div className="field">
          <span className="lbl">Pagamento</span>
          <div className="seg full" role="group" aria-label="Pagamento">
            {Object.entries(PAYMENT_LABEL).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={(editedSession.payment_status || 'pending') === key} onClick={() => setEditedSession({ ...editedSession, payment_status: key })}>{label}</button>
            ))}
          </div>
        </div>
        <div className="field">
          <label className="lbl" htmlFor="sd-value">Valor (R$)</label>
          <input id="sd-value" type="text" inputMode="decimal" className="num" value={displayPrice} onChange={e => setDisplayPrice(e.target.value)} placeholder="0,00" />
        </div>
        <div className="field full">
          <span className="lbl">Meio de pagamento</span>
          <div className="choices">
            {Object.entries(METHOD_LABEL).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className="choice"
                aria-pressed={editedSession.payment_method === key}
                onClick={() => setEditedSession({ ...editedSession, payment_method: editedSession.payment_method === key ? '' : key })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {patientBilling && (patientBilling.payer_name || patientBilling.billing_cycle === 'monthly') && (
        <p className="tip brand">
          <span style={{ flex: 1 }}>
            <b>Lembrete de faturamento.</b>{' '}
            {patientBilling.payer_name ? `Pagador: ${patientBilling.payer_name}` : 'Pagador: o próprio paciente'}
            {patientBilling.billing_cycle === 'monthly' ? ' · acerto mensal' : ' · acerto por sessão'}
          </span>
          {patientBilling.billing_cycle === 'monthly' && session.payment_status !== 'paid' && <span className="chip p-pending">Pendente p/ mensal</span>}
        </p>
      )}

      <div className="form-grid">
        <div className="field full">
          <span className="lbl"><Repeat size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Recorrência</span>
          <div className="choices">
            {Object.entries(RECURRENCE_LABEL).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className="choice"
                aria-pressed={(editedSession.recurrence_period || 'none') === key}
                onClick={() => setEditedSession({ ...editedSession, recurrence_period: key === 'none' ? undefined : key })}
              >
                {key === 'none' ? 'Sem recorrência' : label}
              </button>
            ))}
          </div>
        </div>
        <div className="field full">
          <label className="lbl" htmlFor="sd-when">Data e horário</label>
          <input
            id="sd-when"
            type="datetime-local"
            value={localValue}
            onChange={e => {
              if (!e.target.value) return;
              const localDate = new Date(e.target.value);
              setEditedSession({ ...editedSession, start_time: localDate.toISOString() });
            }}
          />
        </div>
        <div className="field full">
          <label className="lbl" htmlFor="sd-notes">Observações rápidas</label>
          <textarea
            id="sd-notes"
            ref={notesRef}
            value={editedSession.notes || ''}
            onChange={e => setEditedSession({ ...editedSession, notes: e.target.value })}
            placeholder="Ex: teve atraso, falou sobre tal tema…"
            style={{ minHeight: 96 }}
          />
        </div>
      </div>

      <div className="row between wrap" style={{ gap: 10 }}>
        <div className="row gap-4 wrap">
          <button type="button" className="btn-quiet btn-sm" onClick={() => setShowConfirmDelete({ isSeries: false })} disabled={isSaving} style={{ color: 'var(--danger)' }}>
            <Trash2 size={16} /> Excluir
          </button>
          {session.recurring_id && (
            <button type="button" className="btn-quiet btn-sm" onClick={() => setShowConfirmDelete({ isSeries: true })} disabled={isSaving} style={{ color: 'var(--danger)' }}>
              Excluir série
            </button>
          )}
        </div>
        <div className="row gap-8 wrap">
          {onOpenDetail && (
            <button type="button" className="link" onClick={() => { onClose(); onOpenDetail(session.id); }}>
              Evolução <ArrowRight size={16} />
            </button>
          )}
          <button type="button" className="btn-quiet" onClick={onClose}>Cancelar</button>
          <button type="button" className="btn-primary" onClick={handleSave} disabled={isSaving}>
            <Save size={18} /> {isSaving ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </div>
    </Dialog>
  );
};

export default SessionDialog;
