// Formatação e rótulos compartilhados pela interface.

/** "1 sessão", "2 sessões". */
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const brl = (value: number | null | undefined, cents = true) =>
  'R$ ' +
  Number(value || 0).toLocaleString(
    'pt-BR',
    cents ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 }
  );

/** Aceita "200", "200.50", "200,50" e "1.200,50". */
export const parseMoney = (value: string | number | null | undefined): number => {
  if (typeof value === 'number') return value;
  const s = String(value ?? '').replace(/[^\d,.-]/g, '');
  if (s.includes(',')) return parseFloat(s.replace(/\./g, '').replace(',', '.')) || 0;
  return parseFloat(s) || 0;
};

/** Exibe um número como valor editável no padrão brasileiro ("200,00"). */
export const moneyInput = (value: number | null | undefined) =>
  Number(value || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const initials = (name = '') => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '··';
  const first = parts[0][0] || '';
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (first + last).toUpperCase();
};

/** Tom estável (h0–h5) para o avatar de uma pessoa. */
export const hueOf = (seed = '') => {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return 'h' + (h % 6);
};

export const firstName = (name = '') => name.trim().split(/\s+/)[0] || name;

/** Primeiro e último nome ("Ana Paula de Souza" → "Ana Souza"). */
export const shortName = (name = '') => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1]}` : parts[0] || name;
};

export const STATUS_LABEL: Record<string, string> = {
  scheduled: 'Agendada',
  completed: 'Realizada',
  missed: 'Falta',
  cancelled: 'Cancelada',
};

export const PAYMENT_LABEL: Record<string, string> = {
  pending: 'Pendente',
  paid: 'Pago',
  refunded: 'Reembolsado',
};

export const METHOD_LABEL: Record<string, string> = {
  pix: 'PIX',
  dinheiro: 'Dinheiro',
  cartao: 'Cartão',
  transferencia: 'Transferência',
};

export const RECURRENCE_LABEL: Record<string, string> = {
  none: 'Nenhuma',
  weekly: 'Semanal',
  biweekly: 'Quinzenal',
  monthly: 'Mensal',
};

export const HOLIDAY_LABEL: Record<string, string> = {
  national: 'nacional',
  state: 'estadual',
  municipal: 'municipal',
};

export const statusKey = (s?: string | null) => (s && STATUS_LABEL[s] ? s : 'scheduled');
export const paymentKey = (s?: string | null) => (s && PAYMENT_LABEL[s] ? s : 'pending');

export const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

export const localDateKey = (date: Date) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export const longDate = (date: Date) => {
  const s = date.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export const greeting = (date = new Date()) => {
  const h = date.getHours();
  if (h < 12) return 'Bom dia.';
  if (h < 18) return 'Boa tarde.';
  return 'Boa noite.';
};

export const relativeDays = (iso: string | null | undefined) => {
  if (!iso) return null;
  const then = new Date(iso);
  if (isNaN(then.getTime())) return null;
  const days = Math.floor((Date.now() - then.getTime()) / 86400000);
  if (days <= 0) return 'hoje';
  if (days === 1) return 'ontem';
  return `há ${days} dias`;
};
