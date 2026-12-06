// Formato das linhas do banco SQLite, como chegam às telas.

/** Linha genérica de uma consulta (colunas variam conforme o SELECT). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export interface Patient {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  session_value: number | null;
  status: 'active' | 'inactive';
  cpf?: string | null;
  birth_date?: string | null;
  address?: string | null;
  anamnesis?: string | null;
  payer_name?: string | null;
  billing_cycle?: 'per_session' | 'monthly' | null;
  billing_day?: number | string | null;
  deleted_at?: string | null;
  created_at: string;
}

export interface Session {
  id: string;
  patient_id: string;
  patient_name?: string;
  start_time: string;
  end_time?: string | null;
  status: 'scheduled' | 'completed' | 'missed' | 'cancelled' | string;
  payment_status: 'pending' | 'paid' | 'refunded' | string;
  payment_value: number | null;
  payment_method?: string | null;
  notes?: string | null;
  confirmed?: boolean | number;
  confirmation_sent_at?: string | null;
  recurring_id?: string | null;
  recurrence_period?: 'weekly' | 'biweekly' | 'monthly' | null;
  type?: string | null;
  deleted_at?: string | null;
}

export interface BillingReminder {
  id: string;
  patient_id: string;
  patient_name?: string;
  due_date: string;
  amount: number;
  status: 'pending' | 'paid' | string;
  payment_method?: string | null;
  notes?: string | null;
  paid_at?: string | null;
  created_at?: string;
}

export interface PatientDocument {
  id: string;
  patient_id: string;
  name: string;
  path: string;
  category: 'general' | 'anamnesis' | 'timeline' | string;
  created_at: string;
}

export interface MedicalRecord {
  id: string;
  patient_id: string;
  content: string;
  created_at: string;
}

export interface ConfigRow {
  key: string;
  value: string;
}

export interface CountRow {
  count: number;
}

export interface TotalRow {
  total: number | null;
}
