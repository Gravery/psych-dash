import React, { useCallback, useEffect, useState } from 'react';
import { MessageCircle, Check, PhoneOff } from 'lucide-react';
import { querySQL } from '../../db/db';
import Avatar from '../ui/Avatar';
import { firstName, timeOf } from '../../utils/format';
import { describeDay, normalizePhone } from '../../utils/whatsapp';
import { sendConfirmation, sentLabel, setConfirmed } from '../../utils/confirmations';

interface Row {
  id: string;
  patient_id: string;
  patient_name: string;
  phone: string | null;
  start_time: string;
  confirmed: number | null;
  confirmation_sent_at: string | null;
}

interface Props {
  onSelectPatient: (id: string) => void;
  showToast: (message: string, opts?: { type?: 'success' | 'error'; onUndo?: () => void }) => void;
}

/** Sessões do próximo dia com atendimentos (a partir de amanhã, até 7 dias), para confirmar. */
const ConfirmationsCard: React.FC<Props> = ({ onSelectPatient, showToast }) => {
  const [rows, setRows] = useState<Row[]>([]);
  const [day, setDay] = useState<Date | null>(null);

  const load = useCallback(async () => {
    const from = new Date(); from.setDate(from.getDate() + 1); from.setHours(0, 0, 0, 0);
    const to = new Date(from); to.setDate(to.getDate() + 7);
    try {
      const list = await querySQL<Row>(
        `SELECT s.id, s.patient_id, s.start_time, s.confirmed, s.confirmation_sent_at, p.name AS patient_name, p.phone
         FROM sessions s JOIN patients p ON s.patient_id = p.id
         WHERE s.start_time BETWEEN ? AND ? AND s.deleted_at IS NULL AND s.status = 'scheduled'
         AND (s.type IS NULL OR s.type = 'session') ORDER BY s.start_time ASC`,
        [from.toISOString(), to.toISOString()]
      );
      const first = list?.[0] ? new Date(list[0].start_time) : null;
      setDay(first);
      setRows(first ? list.filter((r) => new Date(r.start_time).toDateString() === first.toDateString()) : []);
    } catch (err) {
      console.error('Erro ao carregar confirmações:', err);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga assíncrona do banco ao montar
    load();
    const onChange = () => load();
    window.addEventListener('data-changed', onChange);
    const off = window.electronAPI?.onRefreshData(onChange);
    return () => { window.removeEventListener('data-changed', onChange); off?.(); };
  }, [load]);

  const send = async (r: Row) => {
    try {
      const res = await sendConfirmation(r);
      if (res === 'no-phone') showToast(`${firstName(r.patient_name)} não tem celular no cadastro.`, { type: 'error' });
      else showToast(`Mensagem para ${firstName(r.patient_name)} aberta no WhatsApp. Quando responder, marque como confirmada.`);
    } catch (err) {
      console.error('Erro ao abrir o WhatsApp:', err);
      showToast('Não foi possível abrir o WhatsApp.', { type: 'error' });
    }
  };

  const toggle = async (r: Row) => {
    const next = !r.confirmed;
    await setConfirmed(r.id, next);
    if (next) showToast(`${firstName(r.patient_name)} confirmou a sessão`, { onUndo: () => setConfirmed(r.id, false) });
  };

  const confirmedCount = rows.filter((r) => r.confirmed).length;
  const dayLabel = day ? describeDay(day) : '';

  return (
    <section className="card rise d5" aria-labelledby="cf-h">
      <div className="card-h">
        <div>
          <h2 className="t-h2" id="cf-h">Confirmações</h2>
          <p className="t-sm t-muted">{day ? `Sessões de ${dayLabel.replace(/^(na|no) /, '')}` : 'Nada para confirmar nos próximos 7 dias.'}</p>
        </div>
        {rows.length > 0 && (
          <span className={`chip ${confirmedCount === rows.length ? 's-completed' : ''}`}>{confirmedCount}/{rows.length} confirmadas</span>
        )}
      </div>

      {rows.length > 0 && (
        <div className="col cf-list">
          {rows.map((r) => {
            const hasPhone = !!normalizePhone(r.phone);
            const sent = sentLabel(r.confirmation_sent_at);
            return (
              <div className={`cf-row ${r.confirmed ? 'ok' : ''}`} key={r.id}>
                <Avatar name={r.patient_name} size="sm" />
                <div className="grow" style={{ minWidth: 0 }}>
                  <button type="button" className="strong ellipsis cf-name" onClick={() => onSelectPatient(r.patient_id)}>{r.patient_name}</button>
                  <p className="t-xs t-muted ellipsis">
                    <span className="num">{timeOf(r.start_time)}</span>
                    {' · '}
                    {r.confirmed ? <b className="cf-ok">confirmou</b> : !hasPhone ? 'sem celular no cadastro' : sent ? `mensagem ${sent}` : 'aguardando mensagem'}
                  </p>
                </div>
                {hasPhone ? (
                  <button
                    type="button"
                    className={`cf-wa ${sent ? 'again' : ''}`}
                    onClick={() => send(r)}
                    title={sent ? 'Enviar de novo pelo WhatsApp' : 'Abrir a mensagem no WhatsApp'}
                    aria-label={`${sent ? 'Reenviar' : 'Enviar'} confirmação para ${r.patient_name} pelo WhatsApp`}
                  >
                    <MessageCircle size={16} /> {sent ? 'Reenviar' : 'WhatsApp'}
                  </button>
                ) : (
                  <button type="button" className="icon-btn sm plain" title="Cadastrar o celular" aria-label={`Cadastrar celular de ${r.patient_name}`} onClick={() => onSelectPatient(r.patient_id)}>
                    <PhoneOff size={16} />
                  </button>
                )}
                <button
                  type="button"
                  className="mini ok cf-check"
                  aria-pressed={!!r.confirmed}
                  onClick={() => toggle(r)}
                  title={r.confirmed ? 'Desmarcar confirmação' : 'Paciente confirmou'}
                  aria-label={r.confirmed ? `Desmarcar confirmação de ${r.patient_name}` : `Marcar que ${r.patient_name} confirmou`}
                >
                  <Check size={16} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

export default ConfirmationsCard;
