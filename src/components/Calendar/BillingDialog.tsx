import React, { useState, useEffect } from 'react';
import { CircleDollarSign, Save, CheckCircle, RotateCcw, Trash2 } from 'lucide-react';
import { execSQL, querySQL } from '../../db/db';
import { Dialog, CloseButton } from '../ui/Overlay';
import { METHOD_LABEL, STATUS_LABEL, brl, moneyInput, parseMoney, statusKey } from '../../utils/format';
import type { Row } from '../../types/models';

interface BillingReminder {
  id: string;
  patient_id: string;
  patient_name: string;
  due_date: string;
  amount: number;
  status: string;
  payment_method?: string;
  notes?: string;
  paid_at?: string;
}

interface BillingDialogProps {
  billing: BillingReminder;
  onClose: () => void;
  onUpdate: () => void;
}

const BillingDialog: React.FC<BillingDialogProps> = ({ billing, onClose, onUpdate }) => {
  const [amount, setAmount] = useState(moneyInput(billing.amount || 0));
  const [paymentMethod, setPaymentMethod] = useState(billing.payment_method || '');
  const [notes, setNotes] = useState(billing.notes || '');
  const [linkedSessions, setLinkedSessions] = useState<Row[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const notesRef = React.useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (notesRef.current) {
      notesRef.current.focus({ preventScroll: true });
    }
  }, []);

  useEffect(() => {
    fetchLinkedSessions();
  }, [billing]);

  const fetchLinkedSessions = async () => {
    try {
      const dueDate = new Date(billing.due_date);
      const monthStart = new Date(dueDate.getFullYear(), dueDate.getMonth(), 1).toISOString();
      const monthEnd = new Date(dueDate.getFullYear(), dueDate.getMonth() + 1, 0, 23, 59, 59).toISOString();

      const sessions = await querySQL(
        "SELECT * FROM sessions WHERE patient_id = ? AND start_time BETWEEN ? AND ? AND deleted_at IS NULL AND (type IS NULL OR type = 'session') ORDER BY start_time ASC",
        [billing.patient_id, monthStart, monthEnd]
      );
      setLinkedSessions(sessions || []);

      if (parseMoney(amount) === 0 && sessions && sessions.length > 0) {
        const total = sessions.reduce((sum: number, s: Row) => sum + (s.payment_value || 0), 0);
        setAmount(moneyInput(total));
      }
    } catch (err) {
      console.error('Error fetching linked sessions:', err);
    }
  };

  const done = () => {
    window.dispatchEvent(new Event('data-changed'));
    onUpdate();
    onClose();
  };

  const handleMarkPaid = async () => {
    setIsSaving(true);
    try {
      if (window.electronAPI) {
        await window.electronAPI.markBillingPaid({
          billingId: billing.id,
          paymentMethod: paymentMethod || null,
          amount: parseMoney(amount)
        });
      } else {
        await execSQL(
          "UPDATE billing_reminders SET status = 'paid', paid_at = CURRENT_TIMESTAMP, payment_method = ?, amount = ? WHERE id = ?",
          [paymentMethod || null, parseMoney(amount), billing.id]
        );
      }
      done();
    } catch (err) {
      console.error('Error marking billing as paid:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const [showConfirmRevert, setShowConfirmRevert] = useState(false);
  const [showConfirmDelete, setShowConfirmDelete] = useState(false);

  const handleRevert = async () => {
    setShowConfirmRevert(false);
    setIsSaving(true);
    try {
      if (window.electronAPI) await window.electronAPI.revertBilling({ billingId: billing.id });
      else await execSQL("UPDATE billing_reminders SET status = 'pending', paid_at = NULL, payment_method = NULL WHERE id = ?", [billing.id]);
      done();
    } catch (err) {
      console.error('Error reverting billing:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveNotes = async () => {
    setIsSaving(true);
    try {
      await execSQL(
        "UPDATE billing_reminders SET notes = ?, amount = ? WHERE id = ?",
        [notes, parseMoney(amount), billing.id]
      );
      done();
    } catch (err) {
      console.error('Error saving billing notes:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    setShowConfirmDelete(false);
    setIsSaving(true);
    try {
      await execSQL("UPDATE billing_reminders SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?", [billing.id]);
      done();
    } catch (err) {
      console.error('Error deleting billing:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const isPaid = billing.status === 'paid';
  const dueDate = new Date(billing.due_date);
  const isOverdue = !isPaid && dueDate < new Date();
  const monthLabel = dueDate.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  const statusCls = isPaid ? 'p-paid' : isOverdue ? 's-missed' : 'p-pending';
  const statusText = isPaid ? 'Pago' : isOverdue ? 'Atrasado' : 'Pendente';

  return (
    <Dialog wide labelledBy="bd-h" onClose={onClose}>
      {(showConfirmDelete || showConfirmRevert) && (
        <div className="dialog-cover">
          <span className={`av lg ${showConfirmDelete ? 'h1' : 'h3'}`}>{showConfirmDelete ? <Trash2 size={30} /> : <RotateCcw size={30} />}</span>
          <h3 className="t-h2">{showConfirmDelete ? 'Excluir lembrete?' : 'Reverter pagamento?'}</h3>
          <p className="t-muted" style={{ maxWidth: 360 }}>
            {showConfirmDelete ? 'Esta ação não pode ser desfeita.' : 'A cobrança volta a ficar pendente, e as sessões vinculadas também são revertidas.'}
          </p>
          <div className="row gap-8" style={{ width: '100%', maxWidth: 320 }}>
            <button type="button" className="btn-ghost" style={{ flex: 1 }} onClick={() => { setShowConfirmDelete(false); setShowConfirmRevert(false); }}>Voltar</button>
            <button type="button" className={showConfirmDelete ? 'btn-danger' : 'btn-pop'} style={{ flex: 1 }} onClick={showConfirmDelete ? handleDelete : handleRevert}>Confirmar</button>
          </div>
        </div>
      )}

      <div className="row between" style={{ alignItems: 'flex-start' }}>
        <div className="row">
          <span className="av s-billing"><CircleDollarSign size={22} /></span>
          <div>
            <h2 className="t-h2" id="bd-h">Acerto de pagamento</h2>
            <p className="t-sm t-muted">{billing.patient_name} · {monthLabel}</p>
          </div>
        </div>
        <CloseButton onClick={onClose} />
      </div>

      <div className="soft-box row between wrap">
        <div className="col gap-4">
          <span className={`chip ${statusCls}`}>{statusText}</span>
          {isPaid && billing.paid_at && <span className="t-xs t-muted">Pago em {new Date(billing.paid_at).toLocaleDateString('pt-BR')}</span>}
        </div>
        <div style={{ textAlign: 'right' }}>
          <p className="t-xs t-muted">Vencimento</p>
          <p className="strong num">{dueDate.toLocaleDateString('pt-BR')}</p>
        </div>
      </div>

      <div className="form-grid">
        <div className="field">
          <label className="lbl" htmlFor="bd-amount">Valor (R$)</label>
          <input id="bd-amount" type="text" inputMode="decimal" className="num input-big" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0,00" disabled={isPaid} />
        </div>
        <div className="field">
          <span className="lbl">Meio de pagamento</span>
          <div className="choices">
            {Object.entries(METHOD_LABEL).map(([key, label]) => (
              <button key={key} type="button" className="choice" disabled={isPaid} aria-pressed={paymentMethod === key} onClick={() => setPaymentMethod(paymentMethod === key ? '' : key)}>{label}</button>
            ))}
          </div>
        </div>
      </div>

      {linkedSessions.length > 0 && (
        <div className="field">
          <span className="lbl">Sessões do mês ({linkedSessions.length})</span>
          <div className="col" style={{ maxHeight: 180, overflowY: 'auto', borderRadius: 16, background: 'var(--ground)', padding: '4px 12px' }}>
            {linkedSessions.map(s => {
              const st = statusKey(s.status);
              const sessionPaid = s.payment_status === 'paid';
              return (
                <div key={s.id} className="row between" style={{ padding: '9px 0', borderBottom: '1px solid var(--line)', fontSize: 13.5 }}>
                  <span className="row gap-8 num">
                    <span className={`chip s-${st}`} style={{ height: 22 }}>{STATUS_LABEL[st]}</span>
                    {new Date(s.start_time).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} · {new Date(s.start_time).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                  <span className="row gap-8">
                    <b className="num">{brl(s.payment_value)}</b>
                    <span className={`coin ${sessionPaid ? 'paid' : 'pending'}`} aria-label={sessionPaid ? 'Pago' : 'Pendente'}>$</span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="field">
        <label className="lbl" htmlFor="bd-notes">Observação</label>
        <textarea id="bd-notes" ref={notesRef} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Observações sobre esta cobrança…" style={{ minHeight: 80 }} disabled={isSaving} />
      </div>

      <div className="row between wrap" style={{ gap: 10 }}>
        <div className="row gap-4">
          <button type="button" className="btn-quiet btn-sm" onClick={() => setShowConfirmDelete(true)} disabled={isSaving} style={{ color: 'var(--danger)' }}>
            <Trash2 size={16} /> Excluir
          </button>
          {isPaid && (
            <button type="button" className="btn-quiet btn-sm" onClick={() => setShowConfirmRevert(true)} disabled={isSaving}>
              <RotateCcw size={16} /> Reverter
            </button>
          )}
        </div>
        <div className="row gap-8">
          <button type="button" className="btn-quiet" onClick={onClose}>Cancelar</button>
          {isPaid ? (
            <button type="button" className="btn-primary" onClick={handleSaveNotes} disabled={isSaving}><Save size={18} /> Salvar</button>
          ) : (
            <button type="button" className="btn-primary" onClick={handleMarkPaid} disabled={isSaving}>
              <CheckCircle size={18} /> {isSaving ? 'Processando…' : 'Marcar como pago'}
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
};

export default BillingDialog;
