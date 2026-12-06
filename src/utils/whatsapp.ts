// Confirmação de sessão pelo WhatsApp: monta a mensagem e o link.
// Nada é enviado sozinho: o link abre o WhatsApp com o texto pronto e a pessoa revisa e envia.

import { firstName, localDateKey } from './format';

export const DEFAULT_TEMPLATE =
  'Olá, {nome}! Tudo bem? Passando para confirmar nossa sessão {dia}, às {hora}. Posso contar com a sua presença?';

export const TEMPLATE_FIELDS: [string, string][] = [
  ['{nome}', 'primeiro nome'],
  ['{dia}', 'amanhã, hoje ou o dia da semana'],
  ['{hora}', 'horário da sessão'],
];

/** "app": WhatsApp instalado no computador; "web": wa.me (abre o app ou o WhatsApp Web). */
export type WhatsAppTarget = 'web' | 'app';

/**
 * Número no formato internacional, só dígitos (55 + DDD + número), ou null se não der para usar.
 * Aceita o que costuma estar no cadastro: "(11) 98888-7777", "11988887777", "+55 11 98888-7777", "011 98888 7777".
 */
export function normalizePhone(raw?: string | null): string | null {
  if (!raw) return null;
  let d = String(raw).replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2); // discagem internacional
  if (d.startsWith('0') && (d.length === 11 || d.length === 12)) d = d.slice(1); // 0 + DDD
  if (d.length === 10 || d.length === 11) {
    if (d[0] === '0') return null;
    return `55${d}`;
  }
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) return d;
  // Outro país (com o código já digitado): aceita se tiver tamanho de número internacional.
  if (String(raw).trim().startsWith('+') && d.length >= 8 && d.length <= 15) return d;
  return null;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** "amanhã (terça, 8/12)", "hoje", "na sexta, 11/12". */
export function describeDay(date: Date, now = new Date()): string {
  const key = localDateKey(date);
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
  const weekday = date.toLocaleDateString('pt-BR', { weekday: 'long' }).replace('-feira', '');
  const dm = `${date.getDate()}/${pad(date.getMonth() + 1)}`;
  if (key === localDateKey(now)) return 'hoje';
  if (key === localDateKey(tomorrow)) return `amanhã (${weekday}, ${dm})`;
  const article = date.getDay() === 0 || date.getDay() === 6 ? 'no' : 'na';
  return `${article} ${weekday}, ${dm}`;
}

/** "9h", "14h30". */
export const spokenTime = (date: Date) => `${date.getHours()}h${date.getMinutes() ? pad(date.getMinutes()) : ''}`;

export function buildMessage(template: string, session: { patient_name: string; start_time: string }, now = new Date()): string {
  const date = new Date(session.start_time);
  const fill: Record<string, string> = {
    '{nome}': firstName(session.patient_name),
    '{dia}': describeDay(date, now),
    '{hora}': spokenTime(date),
  };
  return (template.trim() || DEFAULT_TEMPLATE).replace(/\{(nome|dia|hora)\}/gi, (m) => fill[m.toLowerCase()] ?? m);
}

export function whatsappUrl(phone: string, text: string, target: WhatsAppTarget = 'web'): string {
  const encoded = encodeURIComponent(text);
  return target === 'app'
    ? `whatsapp://send?phone=${phone}&text=${encoded}`
    : `https://wa.me/${phone}?text=${encoded}`;
}
