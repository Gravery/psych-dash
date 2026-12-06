// Ações de confirmação de sessão (banco + abrir o WhatsApp).
import { execSQL, querySQL } from '../db/db';
import { DEFAULT_TEMPLATE, buildMessage, normalizePhone, whatsappUrl, type WhatsAppTarget } from './whatsapp';

export interface ConfirmableSession {
  id: string;
  patient_id: string;
  patient_name: string;
  start_time: string;
}

export async function getWhatsAppSettings(): Promise<{ template: string; target: WhatsAppTarget }> {
  const rows = await querySQL("SELECT key, value FROM config WHERE key IN ('whatsapp_template', 'whatsapp_target')");
  const c = Object.fromEntries((rows || []).map((r) => [r.key, r.value]));
  return { template: c.whatsapp_template || DEFAULT_TEMPLATE, target: c.whatsapp_target === 'app' ? 'app' : 'web' };
}

/**
 * Abre o WhatsApp com a mensagem pronta e registra o envio.
 * "no-phone": o paciente não tem um celular utilizável no cadastro.
 */
export async function sendConfirmation(session: ConfirmableSession): Promise<'opened' | 'no-phone'> {
  const [patient] = await querySQL<{ phone: string | null }>('SELECT phone FROM patients WHERE id = ?', [session.patient_id]);
  const phone = normalizePhone(patient?.phone);
  if (!phone) return 'no-phone';
  const { template, target } = await getWhatsAppSettings();
  window.open(whatsappUrl(phone, buildMessage(template, session), target), '_blank', 'noopener');
  await execSQL('UPDATE sessions SET confirmation_sent_at = ? WHERE id = ?', [new Date().toISOString(), session.id]);
  window.dispatchEvent(new Event('data-changed'));
  return 'opened';
}

export async function setConfirmed(sessionId: string, confirmed: boolean) {
  await execSQL('UPDATE sessions SET confirmed = ? WHERE id = ?', [confirmed ? 1 : 0, sessionId]);
  window.dispatchEvent(new Event('data-changed'));
}

/** "enviada às 18:02" / "enviada ontem" / "enviada em 3/12". */
export function sentLabel(iso?: string | null, now = new Date()): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const sameDay = d.toDateString() === now.toDateString();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (sameDay) return `enviada às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  if (d.toDateString() === y.toDateString()) return 'enviada ontem';
  return `enviada em ${d.getDate()}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}
