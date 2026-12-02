import React, { useState, useEffect, useMemo } from 'react';
import { Search, Phone, Mail, ArrowRight, Trash2, Pause, Play, LayoutGrid, List as ListIcon, UserPlus } from 'lucide-react';
import { querySQL, execSQL } from '../../db/db';
import Avatar from '../ui/Avatar';
import Logo from '../ui/Logo';
import { Dialog, Drawer } from '../ui/Overlay';
import { useToast } from '../ui/Toast';
import { brl, firstName, parseMoney } from '../../utils/format';
import './patients.css';

interface Patient {
  id: string;
  name: string;
  phone: string;
  email: string;
  session_value: number;
  status: 'active' | 'inactive';
  cpf?: string;
  birth_date?: string;
  address?: string;
  created_at: string;
}

interface PatientsListProps {
  onSelectPatient: (id: string) => void;
  intent?: string | null;
  onIntentHandled?: () => void;
}

const EMPTY_FORM = {
  name: '', phone: '', email: '', session_value: '', cpf: '', birth_date: '', address: '',
  billing_cycle: 'per_session', billing_day: '', payer_name: '',
};

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const formatCPF = (v: string) => v.replace(/\D/g, '').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2').slice(0, 14);
const formatPhone = (v: string) => v.replace(/\D/g, '').replace(/(\d{2})(\d)/, '($1) $2').replace(/(\d{5})(\d)/, '$1-$2').slice(0, 15);
const showPhone = (v?: string) => (v ? formatPhone(v) : '—');

const nextLabel = (iso?: string) => {
  if (!iso) return 'Sem sessão marcada';
  const d = new Date(iso);
  const today = new Date();
  const time = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) return `Hoje, ${time}`;
  const wd = d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
  return `${wd.charAt(0).toUpperCase() + wd.slice(1)}, ${d.getDate()} ${d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')} · ${time}`;
};

const PatientsList: React.FC<PatientsListProps> = ({ onSelectPatient, intent, onIntentHandled }) => {
  const [patients, setPatients] = useState<Patient[]>([]);
  const [extra, setExtra] = useState<Record<string, { next?: string; done: number; due: number }>>({});
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'inactive'>('active');
  const [view, setView] = useState<'grid' | 'list'>(() => (localStorage.getItem('patients_view') === 'list' ? 'list' : 'grid'));
  const [showAddModal, setShowAddModal] = useState(intent === 'new-patient');
  const [showDeleteModal, setShowDeleteModal] = useState<{ show: boolean; patient?: Patient }>({ show: false });
  const [deleteConfirmName, setDeleteConfirmName] = useState('');
  const [newPatient, setNewPatient] = useState(EMPTY_FORM);
  const [freshId, setFreshId] = useState<string | null>(null);
  const { toast, showToast } = useToast();

  const fetchPatients = async () => {
    try {
      const result = await querySQL<Patient>('SELECT * FROM patients WHERE deleted_at IS NULL ORDER BY name ASC');
      setPatients(result || []);
      const nowIso = new Date().toISOString();
      const [nexts, dones, dues] = await Promise.all([
        querySQL(
          "SELECT patient_id, MIN(start_time) as next FROM sessions WHERE start_time >= ? AND status = 'scheduled' AND deleted_at IS NULL AND (type IS NULL OR type = 'session') GROUP BY patient_id",
          [nowIso]
        ),
        querySQL(
          "SELECT patient_id, COUNT(*) as c FROM sessions WHERE status = 'completed' AND deleted_at IS NULL AND (type IS NULL OR type = 'session') GROUP BY patient_id"
        ),
        querySQL(
          "SELECT patient_id, SUM(payment_value) as total FROM sessions WHERE payment_status = 'pending' AND status IN ('completed', 'missed') AND start_time < ? AND deleted_at IS NULL AND (type IS NULL OR type = 'session') GROUP BY patient_id",
          [nowIso]
        ),
      ]);
      const map: Record<string, { next?: string; done: number; due: number }> = {};
      (result || []).forEach((p: Patient) => { map[p.id] = { done: 0, due: 0 }; });
      (nexts || []).forEach((r) => { if (map[r.patient_id]) map[r.patient_id].next = r.next; });
      (dones || []).forEach((r) => { if (map[r.patient_id]) map[r.patient_id].done = r.c || 0; });
      (dues || []).forEach((r) => { if (map[r.patient_id]) map[r.patient_id].due = r.total || 0; });
      setExtra(map);
    } catch (err) {
      console.error('Error fetching patients:', err);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga assíncrona do banco ao montar
    fetchPatients();
  }, []);

  // A gaveta já abre no primeiro render quando veio de "Novo paciente"
  useEffect(() => {
    if (intent) onIntentHandled?.();
  }, [intent, onIntentHandled]);

  useEffect(() => {
    localStorage.setItem('patients_view', view);
  }, [view]);

  const changed = () => window.dispatchEvent(new Event('data-changed'));

  const handleAddPatient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPatient.name.trim().length < 2) return;
    const id = crypto.randomUUID();
    try {
      await execSQL(
        'INSERT INTO patients (id, name, phone, email, session_value, cpf, birth_date, address, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [id, newPatient.name.trim(), newPatient.phone.replace(/\D/g, ''), newPatient.email, parseMoney(newPatient.session_value), newPatient.cpf.replace(/\D/g, ''), newPatient.birth_date, newPatient.address, 'active']
      );
      if (newPatient.billing_cycle !== 'per_session' || newPatient.payer_name.trim()) {
        try {
          await execSQL('UPDATE patients SET payer_name = ?, billing_cycle = ?, billing_day = ? WHERE id = ?', [
            newPatient.payer_name.trim(), newPatient.billing_cycle, newPatient.billing_day || null, id,
          ]);
          await window.electronAPI?.syncBillingReminders?.({ patientId: id });
        } catch (err) {
          console.warn('Dados de cobrança não puderam ser salvos agora:', err);
        }
      }
      setShowAddModal(false);
      setNewPatient(EMPTY_FORM);
      setFreshId(id);
      if (filterStatus === 'inactive') setFilterStatus('active');
      setSearchTerm('');
      await fetchPatients();
      changed();
      showToast(`${firstName(newPatient.name)} foi cadastrado(a)`);
    } catch (err) {
      console.error('Error adding patient:', err);
      showToast('Não foi possível criar o cadastro.', { type: 'error' });
    }
  };

  const setStatus = async (patient: Patient, status: 'active' | 'inactive', undoable = true) => {
    try {
      await execSQL('UPDATE patients SET status = ? WHERE id = ?', [status, patient.id]);
      await fetchPatients();
      changed();
      if (undoable) {
        showToast(`${firstName(patient.name)} ${status === 'active' ? 'voltou para Ativos' : 'foi para Inativos'}`, {
          onUndo: () => setStatus({ ...patient, status }, patient.status, false),
        });
      }
    } catch (err) {
      console.error('Error toggling status:', err);
    }
  };

  const handleDeletePatient = async () => {
    const target = showDeleteModal.patient;
    if (target && deleteConfirmName.trim() === target.name) {
      try {
        await execSQL('UPDATE patients SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?', [target.id]);
        setShowDeleteModal({ show: false });
        setDeleteConfirmName('');
        await fetchPatients();
        changed();
        showToast(`${firstName(target.name)} foi excluído(a) da lista`);
      } catch (err) {
        console.error('Error deleting patient:', err);
      }
    }
  };

  const counts = useMemo(() => ({
    active: patients.filter(p => p.status === 'active').length,
    inactive: patients.filter(p => p.status !== 'active').length,
    all: patients.length,
  }), [patients]);

  const filteredPatients = useMemo(() => {
    const q = norm(searchTerm.trim());
    return patients.filter(p => {
      const matchesSearch = !q || norm(p.name).includes(q) || norm(p.email || '').includes(q);
      const matchesStatus = filterStatus === 'all' || p.status === filterStatus;
      return matchesSearch && matchesStatus;
    });
  }, [patients, searchTerm, filterStatus]);

  const finOf = (p: Patient) => {
    const due = extra[p.id]?.due || 0;
    return due > 0 ? { text: `${brl(due, false)} em aberto`, cls: 'due' } : { text: 'Em dia', cls: '' };
  };

  const subOf = (p: Patient) => {
    const since = p.created_at ? new Date(p.created_at.replace(' ', 'T')).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }).replace('.', '') : '';
    const done = extra[p.id]?.done || 0;
    return [since && `Desde ${since}`, `${done} ${done === 1 ? 'sessão' : 'sessões'}`].filter(Boolean).join(' · ');
  };

  const statusButtons = (p: Patient) => (
    <>
      <button
        type="button"
        className="icon-btn sm plain"
        onClick={() => setStatus(p, p.status === 'active' ? 'inactive' : 'active')}
        aria-label={p.status === 'active' ? `Mover ${p.name} para inativos` : `Reativar ${p.name}`}
        title={p.status === 'active' ? 'Inativar' : 'Reativar'}
      >
        {p.status === 'active' ? <Pause size={18} /> : <Play size={18} />}
      </button>
      <button
        type="button"
        className="icon-btn sm plain danger"
        onClick={() => { setShowDeleteModal({ show: true, patient: p }); setDeleteConfirmName(''); }}
        aria-label={`Excluir ${p.name}`}
        title="Excluir"
      >
        <Trash2 size={18} />
      </button>
    </>
  );

  return (
    <div>
      <header className="ph">
        <div className="col gap-8">
          <p className="t-eyebrow rise">{counts.active} ativos · {counts.inactive} inativos</p>
          <h1 className="t-hero rise d1">Pacientes</h1>
          <p className="t-muted rise d2">Cadastros, prontuários e a situação financeira de cada pessoa, num olhar.</p>
        </div>
        <div className="ph-actions rise d3">
          <button type="button" className="btn-primary" onClick={() => setShowAddModal(true)}>
            <UserPlus size={18} /> Novo paciente
          </button>
        </div>
      </header>

      <div className="tools rise d3">
        <label className="search">
          <Search size={18} />
          <span className="sr">Buscar por nome ou e-mail</span>
          <input type="search" placeholder="Buscar por nome ou e-mail…" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} />
        </label>
        <div className="seg" role="group" aria-label="Situação">
          {([['active', 'Ativos', counts.active], ['inactive', 'Inativos', counts.inactive], ['all', 'Todos', counts.all]] as const).map(([id, label, n]) => (
            <button key={id} type="button" aria-pressed={filterStatus === id} onClick={() => setFilterStatus(id)}>{label} · {n}</button>
          ))}
        </div>
        <div className="row gap-6">
          <button type="button" className="icon-btn" aria-label="Ver em cartões" aria-pressed={view === 'grid'} onClick={() => setView('grid')}><LayoutGrid size={18} /></button>
          <button type="button" className="icon-btn" aria-label="Ver em lista" aria-pressed={view === 'list'} onClick={() => setView('list')}><ListIcon size={18} /></button>
        </div>
      </div>

      {filteredPatients.length === 0 ? (
        <div className="card empty pop-in">
          <Logo variant="bare" />
          <p className="t-h2" style={{ color: 'var(--ink)' }}>{patients.length === 0 ? 'Seu primeiro paciente começa aqui.' : 'Ninguém por aqui.'}</p>
          <p>
            {patients.length === 0
              ? 'Cadastre quem você atende para organizar agenda, prontuário e cobranças.'
              : searchTerm.trim() ? `Nenhum paciente com “${searchTerm.trim()}” nos filtros atuais.` : 'Nenhum paciente nesta situação.'}
          </p>
          {patients.length === 0 ? (
            <button type="button" className="btn-primary" onClick={() => setShowAddModal(true)}><UserPlus size={18} /> Novo paciente</button>
          ) : (
            <button type="button" className="btn-ghost" onClick={() => { setSearchTerm(''); setFilterStatus('all'); }}>Limpar busca e filtros</button>
          )}
        </div>
      ) : view === 'grid' ? (
        <div className="pgrid">
          {filteredPatients.map((patient, i) => {
            const fin = finOf(patient);
            return (
              <article key={patient.id} className={`card pcard rise d${Math.min(i + 1, 6)} ${patient.status !== 'active' ? 'inactive' : ''} ${freshId === patient.id ? 'fresh' : ''}`}>
                <div className="pc-top">
                  <Avatar name={patient.name} />
                  <div className="grow">
                    <button type="button" className="pc-name" onClick={() => onSelectPatient(patient.id)}>{patient.name}</button>
                    <p className="t-xs t-muted">{subOf(patient)}</p>
                  </div>
                  <div className="pc-acts">{statusButtons(patient)}</div>
                </div>
                <div className="pc-meta">
                  <p>Próxima sessão<b>{patient.status === 'active' ? nextLabel(extra[patient.id]?.next) : 'Inativo'}</b></p>
                  <p>Valor<b className="num">{brl(patient.session_value, false)}/sessão</b></p>
                </div>
                <div className="pc-contact">
                  <span><Phone size={15} /><span className="num">{showPhone(patient.phone)}</span></span>
                  <span><Mail size={15} /><span className="ellipsis">{patient.email || '—'}</span></span>
                </div>
                <div className="pc-foot">
                  <span className={`fin ${fin.cls}`}><i />{fin.text}</span>
                  <span className="go-link">Prontuário <ArrowRight size={16} /></span>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="tbl-wrap rise">
          <table className="tbl ptbl">
            <thead>
              <tr><th>Paciente</th><th>Próxima sessão</th><th>Contato</th><th className="r">Valor</th><th>Financeiro</th><th className="r">Ações</th></tr>
            </thead>
            <tbody>
              {filteredPatients.map(patient => {
                const fin = finOf(patient);
                return (
                  <tr key={patient.id} style={patient.status !== 'active' ? { opacity: 0.72 } : undefined}>
                    <td>
                      <div className="row">
                        <Avatar name={patient.name} size="sm" />
                        <div>
                          <button type="button" className="pname" onClick={() => onSelectPatient(patient.id)}>{patient.name}</button>
                          <p className="t-xs t-muted">{subOf(patient)}</p>
                        </div>
                      </div>
                    </td>
                    <td>{patient.status === 'active' ? nextLabel(extra[patient.id]?.next) : 'Inativo'}</td>
                    <td className="num t-sm">{showPhone(patient.phone)}</td>
                    <td className="r num">{brl(patient.session_value)}</td>
                    <td><span className={`fin ${fin.cls}`}><i />{fin.text}</span></td>
                    <td className="r"><div className="pc-acts" style={{ justifyContent: 'flex-end' }}>{statusButtons(patient)}</div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {showAddModal && (
        <Drawer
          id="np-h"
          eyebrow="Novo cadastro"
          title="Quem vamos acolher?"
          onClose={() => setShowAddModal(false)}
          onSubmit={handleAddPatient}
          footer={
            <>
              <button type="button" className="btn-quiet" onClick={() => setShowAddModal(false)}>Cancelar</button>
              <button type="submit" className="btn-primary" disabled={newPatient.name.trim().length < 2}>Criar cadastro</button>
            </>
          }
        >
          <p className="form-sec">Identificação</p>
          <div className="field">
            <label className="lbl" htmlFor="np-name">Nome completo *</label>
            <input id="np-name" type="text" value={newPatient.name} onChange={e => setNewPatient({ ...newPatient, name: e.target.value })} placeholder="Como consta no documento" required autoFocus />
          </div>
          <div className="form-grid">
            <div className="field">
              <label className="lbl" htmlFor="np-cpf">CPF</label>
              <input id="np-cpf" type="text" inputMode="numeric" className="num" value={newPatient.cpf} onChange={e => setNewPatient({ ...newPatient, cpf: formatCPF(e.target.value) })} placeholder="000.000.000-00" />
            </div>
            <div className="field">
              <label className="lbl" htmlFor="np-birth">Data de nascimento</label>
              <input id="np-birth" type="date" value={newPatient.birth_date} onChange={e => setNewPatient({ ...newPatient, birth_date: e.target.value })} />
            </div>
          </div>
          <p className="form-sec">Contato</p>
          <div className="form-grid">
            <div className="field">
              <label className="lbl" htmlFor="np-phone">Telefone</label>
              <input id="np-phone" type="text" inputMode="tel" className="num" value={newPatient.phone} onChange={e => setNewPatient({ ...newPatient, phone: formatPhone(e.target.value) })} placeholder="(00) 00000-0000" />
            </div>
            <div className="field">
              <label className="lbl" htmlFor="np-email">E-mail</label>
              <input id="np-email" type="email" value={newPatient.email} onChange={e => setNewPatient({ ...newPatient, email: e.target.value })} placeholder="nome@email.com" />
            </div>
            <div className="field full">
              <label className="lbl" htmlFor="np-addr">Endereço residencial</label>
              <textarea id="np-addr" value={newPatient.address} onChange={e => setNewPatient({ ...newPatient, address: e.target.value })} style={{ minHeight: 84 }} />
            </div>
          </div>
          <p className="form-sec">Atendimento</p>
          <div className="form-grid">
            <div className="field">
              <label className="lbl" htmlFor="np-value">Valor padrão da sessão (R$)</label>
              <input id="np-value" type="text" inputMode="decimal" className="num" value={newPatient.session_value} onChange={e => setNewPatient({ ...newPatient, session_value: e.target.value })} placeholder="0,00" />
            </div>
            <div className="field">
              <span className="lbl">Ciclo de cobrança</span>
              <div className="seg full" role="group" aria-label="Ciclo de cobrança">
                <button type="button" aria-pressed={newPatient.billing_cycle === 'per_session'} onClick={() => setNewPatient({ ...newPatient, billing_cycle: 'per_session' })}>Por sessão</button>
                <button type="button" aria-pressed={newPatient.billing_cycle === 'monthly'} onClick={() => setNewPatient({ ...newPatient, billing_cycle: 'monthly' })}>Mensal</button>
              </div>
            </div>
            {newPatient.billing_cycle === 'monthly' && (
              <div className="field pop-in">
                <label className="lbl" htmlFor="np-day">Dia do acerto (1–31)</label>
                <input id="np-day" type="number" min={1} max={31} value={newPatient.billing_day} onChange={e => setNewPatient({ ...newPatient, billing_day: e.target.value })} placeholder="Ex: 5" />
              </div>
            )}
            <div className="field">
              <label className="lbl" htmlFor="np-payer">Responsável pelo pagamento</label>
              <input id="np-payer" type="text" value={newPatient.payer_name} onChange={e => setNewPatient({ ...newPatient, payer_name: e.target.value })} placeholder="Opcional (ex: mãe, pai)" />
            </div>
          </div>
        </Drawer>
      )}

      {showDeleteModal.show && showDeleteModal.patient && (
        <Dialog alert labelledBy="del-h" onClose={() => { setShowDeleteModal({ show: false }); setDeleteConfirmName(''); }}>
          <span className="av lg h1"><Trash2 size={30} /></span>
          <h2 className="t-h1" id="del-h">Excluir paciente?</h2>
          <p className="t-muted">
            Esta ação é irreversível. Para confirmar, digite o nome completo do paciente:
            <b className="del-name">{showDeleteModal.patient.name}</b>
          </p>
          <label className="sr" htmlFor="del-confirm">Nome completo do paciente</label>
          <input id="del-confirm" type="text" value={deleteConfirmName} onChange={e => setDeleteConfirmName(e.target.value)} placeholder="Digite o nome aqui…" autoFocus />
          <div className="row gap-8">
            <button type="button" className="btn-ghost" style={{ flex: 1 }} onClick={() => { setShowDeleteModal({ show: false }); setDeleteConfirmName(''); }}>Cancelar</button>
            <button type="button" className="btn-danger" style={{ flex: 1 }} disabled={deleteConfirmName.trim() !== showDeleteModal.patient.name} onClick={handleDeletePatient}>
              Excluir de vez
            </button>
          </div>
        </Dialog>
      )}
      {toast}
    </div>
  );
};

export default PatientsList;
