// Rotinas que o app roda sozinho (na abertura e após mudanças na agenda).
// Elas mexem em dados existentes, por isso seguem regras estritas:
// - Sessões recorrentes: só ACRESCENTA as próximas ocorrências; nunca altera
//   nem apaga sessões existentes, e não copia anotações clínicas de outra sessão.
// - Acertos mensais: só recria os lembretes gerados pelo app (source = 'auto'),
//   pendentes, do mês atual em diante. Lembretes avulsos, pagos ou de meses
//   anteriores nunca são apagados.

const crypto = require('crypto');

const MONTHS_AHEAD = 6;

function stepDate(date, period) {
  const next = new Date(date);
  if (period === 'weekly') next.setDate(next.getDate() + 7);
  else if (period === 'biweekly') next.setDate(next.getDate() + 14);
  else if (period === 'monthly') next.setMonth(next.getMonth() + 1);
  else return null;
  return next;
}

/**
 * Cria as próximas ocorrências de cada série até o fim do mês seguinte.
 * @returns {number} sessões criadas
 */
function syncRecurringSessions(db, { now = new Date(), newId = () => crypto.randomUUID() } = {}) {
  const horizon = new Date(now);
  horizon.setMonth(horizon.getMonth() + 2);
  horizon.setDate(0);
  horizon.setHours(23, 59, 59, 999);

  const series = db.prepare(`
    SELECT DISTINCT recurring_id FROM sessions
    WHERE recurring_id IS NOT NULL AND recurrence_period IS NOT NULL AND deleted_at IS NULL
  `).all();

  // Modelo da série: a sessão ativa mais recente (valor e período atuais).
  const template = db.prepare(`
    SELECT patient_id, payment_value, recurrence_period FROM sessions
    WHERE recurring_id = ? AND recurrence_period IS NOT NULL AND deleted_at IS NULL
    ORDER BY start_time DESC LIMIT 1
  `);
  // Última ocorrência, inclusive excluídas (uma ocorrência excluída não volta).
  const last = db.prepare('SELECT start_time FROM sessions WHERE recurring_id = ? ORDER BY start_time DESC LIMIT 1');
  const exists = db.prepare('SELECT 1 FROM sessions WHERE recurring_id = ? AND start_time = ?');
  const insert = db.prepare(`
    INSERT INTO sessions (id, patient_id, start_time, status, payment_value, recurring_id, recurrence_period, notes)
    VALUES (?, ?, ?, 'scheduled', ?, ?, ?, NULL)
  `);

  let created = 0;
  db.transaction(() => {
    for (const { recurring_id } of series) {
      const t = template.get(recurring_id);
      const l = last.get(recurring_id);
      if (!t || !l) continue;
      let next = new Date(l.start_time);
      if (Number.isNaN(next.getTime())) continue;
      for (;;) {
        next = stepDate(next, t.recurrence_period);
        if (!next || next > horizon) break;
        const iso = next.toISOString();
        if (!exists.get(recurring_id, iso)) {
          insert.run(newId(), t.patient_id, iso, t.payment_value, recurring_id, t.recurrence_period);
          created++;
        }
      }
    }
  })();
  return created;
}

/**
 * Mantém os lembretes de acerto mensal dos pacientes com cobrança mensal.
 * @returns {{ removed: number, created: number, updated: number }}
 */
function syncBillingReminders(db, { patientId = null, now = new Date(), newId = () => crypto.randomUUID() } = {}) {
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const result = { removed: 0, created: 0, updated: 0 };

  db.transaction(() => {
    // Só lembretes gerados pelo app, pendentes, do mês atual em diante.
    const del = patientId
      ? db.prepare("DELETE FROM billing_reminders WHERE patient_id = ? AND source = 'auto' AND status = 'pending' AND deleted_at IS NULL AND due_date >= ?").run(patientId, monthStart)
      : db.prepare("DELETE FROM billing_reminders WHERE source = 'auto' AND status = 'pending' AND deleted_at IS NULL AND due_date >= ?").run(monthStart);
    result.removed = del.changes;

    const patients = patientId
      ? db.prepare("SELECT id, billing_day FROM patients WHERE id = ? AND billing_cycle = 'monthly' AND billing_day > 0 AND deleted_at IS NULL").all(patientId)
      : db.prepare("SELECT id, billing_day FROM patients WHERE billing_cycle = 'monthly' AND billing_day > 0 AND deleted_at IS NULL").all();

    const findExisting = db.prepare('SELECT id, source FROM billing_reminders WHERE patient_id = ? AND due_date LIKE ? AND deleted_at IS NULL');
    const sumMonth = db.prepare(
      "SELECT SUM(payment_value) as total, COUNT(*) as count FROM sessions WHERE patient_id = ? AND start_time BETWEEN ? AND ? AND deleted_at IS NULL AND (type IS NULL OR type = 'session') AND status != 'cancelled'"
    );
    const insert = db.prepare(
      "INSERT INTO billing_reminders (id, patient_id, due_date, amount, status, notes, source) VALUES (?, ?, ?, ?, 'pending', ?, 'auto')"
    );
    const update = db.prepare("UPDATE billing_reminders SET amount = ?, notes = ? WHERE id = ? AND status = 'pending' AND source = 'auto'");

    for (const p of patients) {
      for (let i = 0; i < MONTHS_AHEAD; i++) {
        const first = new Date(now.getFullYear(), now.getMonth() + i, 1);
        const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
        const due = new Date(first.getFullYear(), first.getMonth(), Math.min(p.billing_day, lastDay), 9, 0, 0);
        const prefix = `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}`;

        const sums = sumMonth.get(
          p.id,
          first.toISOString(),
          new Date(first.getFullYear(), first.getMonth() + 1, 0, 23, 59, 59).toISOString()
        );
        const amount = sums?.total || 0;
        const notes = `Acerto Mensal - ${sums?.count || 0} sessão(ões)`;

        const existing = findExisting.get(p.id, prefix + '%');
        if (!existing) {
          insert.run(newId(), p.id, due.toISOString(), amount, notes);
          result.created++;
        } else if (existing.source === 'auto') {
          result.updated += update.run(amount, notes, existing.id).changes;
        }
      }
    }
  })();
  return result;
}

module.exports = { syncRecurringSessions, syncBillingReminders, stepDate };
