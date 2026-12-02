import React, { useState, useEffect, useMemo } from 'react';
import { ArrowLeft, Save, FileText, Clock, File, Download, Upload, CalendarPlus, Trash2, Smartphone, Phone, Mail, Cake, PenLine, Repeat } from 'lucide-react';
import { querySQL, execSQL } from '../../db/db';
import type { Row } from '../../types/models';
import SessionDialog from '../Calendar/SessionDialog';
import Avatar from '../ui/Avatar';
import { Dialog, Drawer, CloseButton } from '../ui/Overlay';
import { useToast } from '../ui/Toast';
import { useHolidays } from '../../hooks/useHolidays';
import { brl, localDateKey, moneyInput, parseMoney, plural, PAYMENT_LABEL, paymentKey, RECURRENCE_LABEL, STATUS_LABEL, statusKey } from '../../utils/format';
import './patients.css';

interface Document {
  id: string;
  name: string;
  path: string;
  category: string;
  created_at: string;
}

interface Patient {
  id: string;
  name: string;
  phone: string;
  email: string;
  session_value: number;
  cpf?: string;
  birth_date?: string;
  address?: string;
  anamnesis?: string;
  status: string;
  created_at: string;
  payer_name?: string;
  billing_cycle?: string;
  billing_day?: string | number;
}

interface PatientDetailProps {
  id: string | null;
  onBack: () => void;
  onOpenSession?: (id: string) => void;
}

type Tab = 'records' | 'anamnesis' | 'sessions' | 'docs' | 'data';
const TABS: { id: Tab; label: string }[] = [
  { id: 'records', label: 'Prontuário' },
  { id: 'anamnesis', label: 'Anamnese' },
  { id: 'sessions', label: 'Sessões' },
  { id: 'docs', label: 'Documentos' },
  { id: 'data', label: 'Dados' },
];

const BRAND_RGB: [number, number, number] = [15, 81, 53];

const extOf = (name: string) => {
  const ext = (name.split('.').pop() || '').toUpperCase().slice(0, 4);
  const cls = ['JPG', 'JPEG', 'PNG', 'GIF', 'WEBP', 'HEIC'].includes(ext) ? 'img' : ext === 'PDF' ? '' : 'doc';
  return { ext: ext || 'ARQ', cls };
};

const PatientDetail: React.FC<PatientDetailProps> = ({ id, onBack, onOpenSession }) => {
  const [patient, setPatient] = useState<Patient | null>(null);
  const [medicalRecords, setMedicalRecords] = useState<Row[]>([]);
  const [sessions, setSessions] = useState<Row[]>([]);
  const [newRecord, setNewRecord] = useState('');
  const [activeTab, setActiveTab] = useState<Tab>('records');
  const [isSaving, setIsSaving] = useState(false);
  const [anamnesis, setAnamnesis] = useState('');
  const [documents, setDocuments] = useState<Document[]>([]);
  const [selectedSession, setSelectedSession] = useState<Row | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [showMobileUpload, setShowMobileUpload] = useState(false);
  const [lanInfo, setLanInfo] = useState<{ ip: string; port: number; url: string; qrCode: string } | null>(null);
  const [fileToDelete, setFileToDelete] = useState<{ id: string; name: string } | null>(null);
  const { toast, showToast } = useToast();
  const [newSession, setNewSession] = useState({
    date: localDateKey(new Date()),
    time: '09:00',
    payment_value: '',
    notes: '',
    recurrence: 'none'
  });
  const [editForm, setEditForm] = useState({
    name: '',
    cpf: '',
    phone: '',
    email: '',
    address: '',
    payer_name: '',
    billing_cycle: 'per_session',
    billing_day: ''
  });
  const { isHoliday } = useHolidays(new Date().getFullYear());

  const fetchData = async () => {
    if (!id) return;
    try {
      const pResult = await querySQL<Patient & Row>('SELECT * FROM patients WHERE id = ?', [id]);
      if (pResult && pResult[0]) {
        setPatient(pResult[0]);
        setAnamnesis(pResult[0].anamnesis || '');
        setEditForm({
          name: pResult[0].name || '',
          cpf: formatCPF(pResult[0].cpf || ''),
          phone: formatPhone(pResult[0].phone || ''),
          email: pResult[0].email || '',
          address: pResult[0].address || '',
          payer_name: pResult[0].payer_name || '',
          billing_cycle: pResult[0].billing_cycle || 'per_session',
          billing_day: pResult[0].billing_day ? String(pResult[0].billing_day) : ''
        });
      }

      const dResult = await querySQL<Document>('SELECT * FROM documents WHERE patient_id = ? AND deleted_at IS NULL ORDER BY created_at DESC', [id]);
      setDocuments(dResult || []);

      const rResult = await querySQL('SELECT * FROM medical_records WHERE patient_id = ? AND deleted_at IS NULL ORDER BY created_at DESC', [id]);
      setMedicalRecords(rResult || []);

      const sResult = await querySQL("SELECT * FROM sessions WHERE patient_id = ? AND deleted_at IS NULL AND (type IS NULL OR type = 'session') ORDER BY start_time DESC", [id]);
      setSessions(sResult || []);

    } catch (err) {
      console.error('Error fetching patient detail:', err);
    }
  };

  // Versão leve: atualiza apenas listas (sessões, documentos, prontuário)
  // Nunca toca em patient, anamnesis ou editForm para não interferir na digitação
  const isRefreshing = React.useRef(false);

  const refreshLists = async () => {
    if (!id || isRefreshing.current) return;
    isRefreshing.current = true;
    try {
      const [dResult, rResult, sResult] = await Promise.all([
        querySQL<Document>('SELECT * FROM documents WHERE patient_id = ? AND deleted_at IS NULL ORDER BY created_at DESC', [id]),
        querySQL('SELECT * FROM medical_records WHERE patient_id = ? AND deleted_at IS NULL ORDER BY created_at DESC', [id]),
        querySQL("SELECT * FROM sessions WHERE patient_id = ? AND deleted_at IS NULL AND (type IS NULL OR type = 'session') ORDER BY start_time DESC", [id])
      ]);

      setDocuments(dResult || []);
      setMedicalRecords(rResult || []);
      setSessions(sResult || []);
    } catch (err) {
      console.error('Error refreshing lists:', err);
    } finally {
      isRefreshing.current = false;
    }
  };

  useEffect(() => {
    fetchData();

    let unsub: (() => void) | null = null;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    if (window.electronAPI?.onRefreshData) {
      unsub = window.electronAPI.onRefreshData((data) => {
        if (!data || data.patientId === id) {
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => refreshLists(), 300);
        }
      });
    }
    return () => {
      if (unsub) unsub();
      if (debounceTimer) clearTimeout(debounceTimer);
    };
  }, [id]);

  const handleAddRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRecord.trim() || !id) return;
    setIsSaving(true);
    try {
      await execSQL(
        'INSERT INTO medical_records (id, patient_id, content) VALUES (?, ?, ?)',
        [crypto.randomUUID(), id, newRecord]
      );
      setNewRecord('');
      refreshLists();
      showToast('Registro salvo no prontuário');
    } catch (err) {
      console.error('Error adding medical record:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleExportPDF = async () => {
    if (!patient) return;
    const { jsPDF } = await import('jspdf'); // carregado só ao gerar o PDF
    const doc = new jsPDF();
    doc.setFontSize(20);
    doc.setTextColor(...BRAND_RGB);
    doc.text(`Prontuário - ${patient.name}`, 20, 20);
    doc.setTextColor(0);
    doc.setFontSize(12);
    doc.text(`CPF: ${patient.cpf || '---'} | Tel: ${patient.phone || '---'}`, 20, 30);
    doc.text(`Email: ${patient.email || '---'}`, 20, 37);
    doc.line(20, 42, 190, 42);

    let y = 52;
    medicalRecords.forEach(record => {
      if (y > 270) { doc.addPage(); y = 20; }
      doc.setFontSize(10);
      doc.setTextColor(100);
      doc.text(new Date(record.created_at).toLocaleDateString('pt-BR'), 20, y);
      doc.setTextColor(0);
      doc.setFontSize(11);
      const splitText = doc.splitTextToSize(record.content, 170);
      doc.text(splitText, 20, y + 7);
      y += (splitText.length * 6) + 15;
    });

    doc.save(`${patient.name.replace(/\s+/g, '_')}_prontuario.pdf`);
    showToast('Prontuário exportado em PDF');
  };

  const toggleSessionPayment = async (sessionId: string, currentStatus: string) => {
    const newStatus = currentStatus === 'paid' ? 'pending' : 'paid';
    try {
      await execSQL('UPDATE sessions SET payment_status = ? WHERE id = ?', [newStatus, sessionId]);
      refreshLists();
      window.dispatchEvent(new Event('data-changed'));
    } catch (err) {
      console.error('Error toggling payment status:', err);
    }
  };

  const handleUpdatePatient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    setIsSaving(true);
    try {
      await execSQL(
        'UPDATE patients SET name = ?, cpf = ?, phone = ?, email = ?, address = ?, anamnesis = ?, payer_name = ?, billing_cycle = ?, billing_day = ? WHERE id = ?',
        [editForm.name, editForm.cpf.replace(/\D/g, ''), editForm.phone.replace(/\D/g, ''), editForm.email, editForm.address, anamnesis, editForm.payer_name, editForm.billing_cycle, editForm.billing_day || null, id]
      );

      await window.electronAPI?.syncBillingReminders?.({ patientId: id });

      await fetchData();
      window.dispatchEvent(new Event('data-changed'));
      showToast(activeTab === 'anamnesis' ? 'Anamnese salva' : 'Dados atualizados com sucesso');
    } catch (err) {
      console.error('Error updating patient:', err);
      showToast('Erro ao salvar dados.', { type: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleFileUpload = async (category: string = 'general') => {
    if (!id) return;
    setIsSaving(true);
    try {
      const res = await window.electronAPI?.file.upload(id, category);
      if (res?.success) {
        refreshLists();
        showToast('Documento anexado');
      }
    } catch (err) {
      console.error('Error uploading file:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleFileOpen = async (path: string) => {
    await window.electronAPI?.file.open(path);
  };

  const handleFileDelete = async () => {
    if (!fileToDelete) return;
    const { id: fileId } = fileToDelete;
    setFileToDelete(null);

    const api = window.electronAPI;
    if (!api?.file?.delete) {
      console.error('API de exclusão não encontrada. Reinicie o aplicativo.');
      showToast('Erro técnico: reinicie o app para aplicar a atualização.', { type: 'error' });
      return;
    }

    const res = await api.file.delete(fileId);
    if (res.success) {
      refreshLists();
      showToast('Arquivo excluído');
    } else {
      showToast('Erro ao excluir arquivo.', { type: 'error' });
    }
  };

  const handleOpenMobileUpload = async (category: string = 'general') => {
    if (window.electronAPI?.getLanInfo) {
      setLanInfo(null);
      setShowMobileUpload(true);
      const info = await window.electronAPI.getLanInfo({ patientId: id, category });
      setLanInfo(info);
    } else {
      showToast('O envio pelo celular funciona no aplicativo desktop.', { type: 'error' });
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (!id) return;

    const files = e.dataTransfer.files;
    if (files.length > 0) {
      showToast('Por segurança, use o botão "Anexar" para selecionar arquivos.', { type: 'error' });
    }
  };

  const formatCPF = (v: string) => v.replace(/\D/g, '').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2').slice(0, 14);
  const formatPhone = (v: string) => v.replace(/\D/g, '').replace(/(\d{2})(\d)/, '($1) $2').replace(/(\d{5})(\d)/, '$1-$2').slice(0, 15);

  const handleAddSessionFromDetail = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    const startDateTime = `${newSession.date}T${newSession.time}:00`;
    const value = parseMoney(newSession.payment_value) || patient?.session_value || 0;
    const recurringId = newSession.recurrence !== 'none' ? crypto.randomUUID() : null;

    const period = newSession.recurrence !== 'none' ? newSession.recurrence : null;

    try {
      // Mesmo fluxo da Agenda: a série guarda o período e a sincronização do app
      // mantém as próximas sessões criadas (antes a série parava na 2ª sessão).
      await execSQL(
        'INSERT INTO sessions (id, patient_id, start_time, status, payment_value, recurring_id, recurrence_period, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [crypto.randomUUID(), id, new Date(startDateTime).toISOString(), 'scheduled', value, recurringId, period, newSession.notes]
      );

      if (period && window.electronAPI) {
        await window.electronAPI.syncRecurringSessions();
      } else if (period) {
        // Sem o app desktop não há sincronização: cria a próxima ocorrência.
        const nextDate = new Date(startDateTime);
        if (period === 'weekly') nextDate.setDate(nextDate.getDate() + 7);
        else if (period === 'biweekly') nextDate.setDate(nextDate.getDate() + 14);
        else if (period === 'monthly') nextDate.setMonth(nextDate.getMonth() + 1);
        await execSQL(
          'INSERT INTO sessions (id, patient_id, start_time, status, payment_value, recurring_id, recurrence_period, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [crypto.randomUUID(), id, nextDate.toISOString(), 'scheduled', value, recurringId, period, newSession.notes]
        );
      }
      if (id) await window.electronAPI?.syncBillingReminders({ patientId: id });

      setShowAddModal(false);
      refreshLists();
      window.dispatchEvent(new Event('data-changed'));
      showToast(newSession.recurrence !== 'none' ? 'Sessões agendadas' : 'Sessão agendada');
    } catch (err) {
      console.error('Error adding session:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleGenerateBillingPDF = async () => {
    if (!patient) return;
    const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]); // carregados só ao gerar o PDF
    const now = new Date();
    const firstDay = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59).toISOString();

    const monthlySessions = sessions.filter(s => s.start_time >= firstDay && s.start_time <= lastDay && s.status === 'completed');

    const doc = new jsPDF();
    doc.setFontSize(22);
    doc.setTextColor(...BRAND_RGB);
    doc.text("RECIBO DE PRESTAÇÃO DE SERVIÇOS", 105, 20, { align: 'center' });

    doc.setFontSize(12);
    doc.setTextColor(50);
    doc.text(`Paciente: ${patient.name}`, 20, 40);
    doc.text(`Mês de Referência: ${now.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}`, 20, 48);

    const tableData = monthlySessions.map(s => [
      new Date(s.start_time).toLocaleDateString('pt-BR'),
      "Sessão de Psicoterapia",
      `R$ ${(s.payment_value || 0).toFixed(2)}`
    ]);

    autoTable(doc, {
      startY: 60,
      head: [['Data', 'Descrição', 'Valor']],
      body: tableData,
      theme: 'striped',
      headStyles: { textColor: [255, 255, 255], fontStyle: 'bold', fillColor: BRAND_RGB },
      styles: { fontSize: 10 }
    });

    const total = monthlySessions.reduce((acc, s) => acc + (s.payment_value || 0), 0);
    const finalY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;
    doc.setFontSize(14);
    doc.text(`TOTAL DO MÊS: R$ ${total.toFixed(2)}`, 140, finalY);

    doc.save(`Recibo_${patient.name.replace(/\s+/g, '_')}_${now.getMonth() + 1}.pdf`);
    showToast('Cobrança do mês gerada em PDF');
  };

  const stats = useMemo(() => {
    const done = sessions.filter(s => s.status === 'completed').length;
    const missed = sessions.filter(s => s.status === 'missed').length;
    const nowIso = new Date().toISOString();
    const due = sessions
      .filter(s => s.payment_status === 'pending' && (s.status === 'completed' || s.status === 'missed') && s.start_time < nowIso)
      .reduce((acc, s) => acc + (s.payment_value || 0), 0);
    return { done, missed, attendance: done + missed > 0 ? Math.round((done / (done + missed)) * 100) : null, due };
  }, [sessions]);

  const timeline = useMemo(() => [
    ...medicalRecords.map((r): Row => ({ ...r, type: 'manual' })),
    ...sessions.filter(s => s.notes && s.notes.trim() && s.type !== 'billing').map(s => ({ ...s, type: 'session', content: s.notes, created_at: s.start_time })),
    ...documents.filter(d => d.category === 'timeline').map(d => ({ ...d, type: 'file', content: d.name, created_at: d.created_at, path: d.path }))
  ].sort((a, b) => b.created_at.localeCompare(a.created_at)), [medicalRecords, sessions, documents]);

  const lastNotes = useMemo(() => {
    const nowIso = new Date().toISOString();
    return sessions.find(s => s.start_time <= nowIso && s.notes && s.notes.trim()) || null;
  }, [sessions]);

  const upcoming = useMemo(() => {
    const nowIso = new Date().toISOString();
    return sessions.filter(s => s.start_time >= nowIso && s.status === 'scheduled').sort((a, b) => a.start_time.localeCompare(b.start_time)).slice(0, 3);
  }, [sessions]);

  if (!patient) return null;

  const generalDocs = documents.filter(d => !d.category || d.category === 'general');
  const anamnesisDocs = documents.filter(d => d.category === 'anamnesis');
  const tabIndex = TABS.findIndex(t => t.id === activeTab);
  const age = patient.birth_date ? Math.floor((Date.now() - new Date(patient.birth_date + 'T12:00:00').getTime()) / 31557600000) : null;
  const monthly = patient.billing_cycle === 'monthly';

  const fileCard = (doc: Document) => {
    const { ext, cls } = extOf(doc.name);
    return (
      <div key={doc.id} className="fcard">
        <span className={`ftype ${cls}`}>{ext}</span>
        <button type="button" className="fopen strong ellipsis" style={{ textAlign: 'left' }} onClick={() => handleFileOpen(doc.path)} title={doc.name}>
          {doc.name}
        </button>
        <span className="t-xs t-muted">{new Date(doc.created_at).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
        <button type="button" className="icon-btn sm plain danger fdel" aria-label={`Excluir ${doc.name}`} onClick={() => setFileToDelete({ id: doc.id, name: doc.name })}>
          <Trash2 size={16} />
        </button>
      </div>
    );
  };

  return (
    <div>
      <button type="button" className="back" onClick={onBack}><ArrowLeft size={18} /> Pacientes</button>

      <section className="card prof rise">
        <Avatar name={patient.name} size="lg" />
        <div className="prof-info">
          <h1 className="t-h1">{patient.name}</h1>
          <div className="row wrap gap-8">
            <span className={`chip ${patient.status === 'active' ? 's-completed' : 's-cancelled'}`}>{patient.status === 'active' ? 'Em atendimento' : 'Inativo'}</span>
            <span className="chip plain">{monthly ? `Mensal${patient.billing_day ? ` · dia ${patient.billing_day}` : ''}` : 'Por sessão'} · {brl(patient.session_value, false)}</span>
            {patient.payer_name && <span className="chip plain">Resp.: {patient.payer_name}</span>}
            {patient.created_at && <span className="chip plain">Desde {new Date(patient.created_at.replace(' ', 'T')).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }).replace('.', '')}</span>}
          </div>
          <div className="prof-contact">
            <span><Phone size={15} /><span className="num">{patient.phone ? formatPhone(patient.phone) : 'Sem telefone'}</span></span>
            {patient.email && <span><Mail size={15} />{patient.email}</span>}
            {patient.birth_date && <span><Cake size={15} />{new Date(patient.birth_date + 'T12:00:00').toLocaleDateString('pt-BR')}{age !== null ? ` · ${age} anos` : ''}</span>}
            <span className="num">CPF {patient.cpf ? formatCPF(patient.cpf) : 'não informado'}</span>
          </div>
        </div>
        <div className="prof-acts">
          <button type="button" className="btn-ghost" onClick={handleGenerateBillingPDF}><Download size={18} /> Cobrança do mês</button>
          <button type="button" className="btn-ghost" onClick={handleExportPDF}><FileText size={18} /> Exportar prontuário</button>
          <button type="button" className="btn-primary" onClick={() => setShowAddModal(true)}><CalendarPlus size={18} /> Agendar</button>
        </div>
      </section>

      <section className="stats" aria-label="Indicadores">
        <div className="stat rise d1"><p className="t-eyebrow">Realizadas</p><b>{stats.done}</b></div>
        <div className="stat rise d2"><p className="t-eyebrow">Faltas</p><b>{stats.missed}</b></div>
        <div className="stat rise d3">
          <p className="t-eyebrow">Assiduidade</p>
          <b>{stats.attendance === null ? '—' : `${stats.attendance}%`}</b>
          {stats.attendance !== null && <div className="bar"><span style={{ width: `${stats.attendance}%` }} /></div>}
        </div>
        <div className="stat rise d4">
          <p className="t-eyebrow">Financeiro</p>
          <b style={{ color: stats.due > 0 ? 'var(--pop-text)' : 'var(--brand-text)' }}>{stats.due > 0 ? brl(stats.due, false) : 'Em dia'}</b>
        </div>
      </section>

      <div className="tabs-wrap rise d4">
        <div className="tabs" role="tablist" aria-label="Seções do paciente">
          {TABS.map(t => (
            <button key={t.id} type="button" role="tab" aria-selected={activeTab === t.id} onClick={() => setActiveTab(t.id)}>{t.label}</button>
          ))}
          <span className="tab-ink" aria-hidden="true" style={{ transform: `translateX(${tabIndex * 100}%)` }} />
        </div>
      </div>

      {activeTab === 'records' && (
        <div className="split" role="tabpanel">
          <div className="stack">
            <form className="card composer rise" onSubmit={handleAddRecord}>
              <div className="row between wrap">
                <h2 className="t-h2">Nova evolução</h2>
                <div className="row gap-6 wrap">
                  <button type="button" className="btn-quiet btn-sm" onClick={() => handleOpenMobileUpload('timeline')}><Smartphone size={16} /> Do celular</button>
                  <button type="button" className="btn-quiet btn-sm" onClick={() => handleFileUpload('timeline')}><Upload size={16} /> Anexar arquivo</button>
                </div>
              </div>
              <label className="sr" htmlFor="new-record">Texto da evolução</label>
              <textarea id="new-record" value={newRecord} onChange={e => setNewRecord(e.target.value)} placeholder="Escreva as anotações da sessão…" style={{ minHeight: 150 }} />
              <div className="row between wrap">
                <p className="t-xs t-muted">Fica registrado com a data e a hora de agora.</p>
                <button type="submit" className="btn-primary" disabled={!newRecord.trim() || isSaving}><Save size={18} /> Salvar no prontuário</button>
              </div>
            </form>

            {timeline.length === 0 ? (
              <div className="card empty"><p>O prontuário ainda está vazio. A primeira evolução aparece aqui.</p></div>
            ) : timeline.map((record: Row, i: number) => (
              <article key={`${record.type}-${record.id}`} className={`rec rise d${Math.min(i + 1, 6)}`}>
                <span className={`rec-ico ${record.type}`}>
                  {record.type === 'session' ? <Clock size={18} /> : record.type === 'file' ? <File size={18} /> : <PenLine size={18} />}
                </span>
                <div className="grow">
                  <p className="strong">{record.type === 'session' ? 'Evolução de sessão' : record.type === 'file' ? 'Arquivo anexado' : 'Anotação'}</p>
                  <p className="t-xs t-muted">{new Date(record.created_at).toLocaleString('pt-BR', { dateStyle: 'long', timeStyle: 'short' })}</p>
                  {record.type === 'file' ? (
                    <button type="button" className="file-chip" onClick={() => handleFileOpen(record.path)}><File size={16} />{record.content}<span className="t-xs t-muted">· abrir</span></button>
                  ) : (
                    <p className="txt">{record.content}</p>
                  )}
                </div>
              </article>
            ))}
          </div>

          <div className="stack">
            <section className="card sticky rise d2">
              <p className="t-eyebrow">Anotações rápidas</p>
              {lastNotes ? (
                <>
                  <p className="t-xs" style={{ marginTop: 4, opacity: .85 }}>Da sessão de {new Date(lastNotes.start_time).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' })}</p>
                  <p className="pre" style={{ marginTop: 10, lineHeight: 1.6 }}>{lastNotes.notes}</p>
                </>
              ) : (
                <p className="t-sm" style={{ marginTop: 8 }}>As anotações rápidas da última sessão aparecem aqui, para consulta no início da próxima.</p>
              )}
            </section>
            <section className="card rise d3">
              <div className="card-h"><h2 className="t-h3">Próximas sessões</h2></div>
              {upcoming.length === 0 ? (
                <p className="t-sm t-muted">Nenhuma sessão marcada.</p>
              ) : upcoming.map(s => {
                const d = new Date(s.start_time);
                const hol = isHoliday(localDateKey(d));
                const today = d.toDateString() === new Date().toDateString();
                return (
                  <div className="up" key={s.id}>
                    <span className={`chip ${hol ? 'hol' : 's-scheduled'}`}>{hol ? 'Feriado' : today ? 'Hoje' : 'Agendada'}</span>
                    <button type="button" className="grow num" style={{ textAlign: 'left' }} onClick={() => setSelectedSession(s)}>
                      {d.toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short' })} · {d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                    </button>
                  </div>
                );
              })}
            </section>
          </div>
        </div>
      )}

      {activeTab === 'anamnesis' && (
        <div className="split" role="tabpanel">
          <section className="card composer rise">
            <div className="row between wrap">
              <h2 className="t-h2">Anamnese psicológica</h2>
              <button type="button" className="btn-primary" onClick={handleUpdatePatient} disabled={isSaving}><Save size={18} /> Salvar anamnese</button>
            </div>
            <label className="sr" htmlFor="anamnesis">Anamnese</label>
            <textarea id="anamnesis" value={anamnesis} onChange={e => setAnamnesis(e.target.value)} placeholder="História de vida, queixa principal, antecedentes familiares…" style={{ minHeight: 420, fontSize: 15.5, lineHeight: 1.7 }} />
          </section>
          <section className="card rise d2">
            <div className="card-h"><h2 className="t-h3">Anexos da anamnese</h2></div>
            <p className="t-sm t-muted" style={{ marginBottom: 12 }}>Testes, desenhos, fotos ou relatórios iniciais específicos do paciente.</p>
            <div className="row gap-8 wrap" style={{ marginBottom: 14 }}>
              <button type="button" className="btn-ghost btn-sm" onClick={() => handleOpenMobileUpload('anamnesis')}><Smartphone size={16} /> Do celular</button>
              <button type="button" className="btn-ghost btn-sm" onClick={() => handleFileUpload('anamnesis')}><Upload size={16} /> Anexar arquivo</button>
            </div>
            {anamnesisDocs.length > 0 ? (
              <div className="col gap-8">{anamnesisDocs.map(fileCard)}</div>
            ) : (
              <p className="t-sm t-muted">Nenhum arquivo anexado à anamnese ainda.</p>
            )}
          </section>
        </div>
      )}

      {activeTab === 'sessions' && (
        <div role="tabpanel" className="rise">
          <div className="row wrap gap-8" style={{ marginBottom: 14 }}>
            <span className="chip s-completed">{plural(stats.done, 'realizada', 'realizadas')}</span>
            <span className="chip s-missed">{plural(stats.missed, 'falta', 'faltas')}</span>
            <span className="chip s-scheduled">{plural(sessions.filter(s => statusKey(s.status) === 'scheduled').length, 'agendada', 'agendadas')}</span>
          </div>
          {sessions.length === 0 ? (
            <div className="card empty"><p>Nenhuma sessão registrada ainda.</p></div>
          ) : (
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr><th>Data e hora</th><th>Sessão</th><th>Pagamento</th><th className="r">Valor</th><th className="r">Ações</th></tr></thead>
                <tbody>
                  {sessions.map(s => {
                    const st = statusKey(s.status);
                    const pg = paymentKey(s.payment_status);
                    return (
                      <tr key={s.id}>
                        <td className="num strong">{new Date(s.start_time).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</td>
                        <td><span className={`chip s-${st}`}>{STATUS_LABEL[st]}</span></td>
                        <td>
                          <button type="button" className={`chip p-${pg}`} style={{ cursor: 'pointer' }} onClick={() => toggleSessionPayment(s.id, s.payment_status)} title="Alternar pago/pendente">
                            {PAYMENT_LABEL[pg]}
                          </button>
                        </td>
                        <td className="r num">{brl(s.payment_value)}</td>
                        <td className="r">
                          <div className="row gap-4" style={{ justifyContent: 'flex-end' }}>
                            <button type="button" className="btn-quiet btn-sm" onClick={() => setSelectedSession(s)}>Editar</button>
                            {onOpenSession && <button type="button" className="btn-quiet btn-sm" onClick={() => onOpenSession(s.id)}>Evolução</button>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {activeTab === 'docs' && (
        <div role="tabpanel" className="rise">
          <div
            className={`drop ${isDragging ? 'dragging' : ''}`}
            onDragOver={e => { e.preventDefault(); setIsDragging(true); }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
          >
            <Upload size={34} />
            <b style={{ color: 'var(--ink)' }}>Contratos, exames e avaliações externas</b>
            <span className="t-sm">Use os botões abaixo para anexar com segurança.</span>
            <div className="row gap-8 wrap" style={{ justifyContent: 'center', marginTop: 6 }}>
              <button type="button" className="btn-ghost" onClick={() => handleOpenMobileUpload('general')}><Smartphone size={18} /> Receber do celular</button>
              <button type="button" className="btn-primary" onClick={() => handleFileUpload('general')}><Upload size={18} /> Anexar documento</button>
            </div>
          </div>
          {generalDocs.length > 0 ? (
            <div className="files">{generalDocs.map(fileCard)}</div>
          ) : (
            <p className="t-sm t-muted" style={{ marginTop: 16, textAlign: 'center' }}>Nenhum documento anexado ainda.</p>
          )}
        </div>
      )}

      {activeTab === 'data' && (
        <form className="card rise" role="tabpanel" style={{ maxWidth: 880 }} onSubmit={handleUpdatePatient}>
          <div className="form-grid">
            <p className="form-sec full">Dados cadastrais</p>
            <div className="field full">
              <label className="lbl" htmlFor="d-name">Nome completo</label>
              <input id="d-name" type="text" value={editForm.name} onChange={e => setEditForm({ ...editForm, name: e.target.value })} required />
            </div>
            <div className="field">
              <label className="lbl" htmlFor="d-cpf">CPF</label>
              <input id="d-cpf" type="text" className="num" value={editForm.cpf} onChange={e => setEditForm({ ...editForm, cpf: formatCPF(e.target.value) })} />
            </div>
            <div className="field">
              <label className="lbl" htmlFor="d-phone">Telefone</label>
              <input id="d-phone" type="text" className="num" value={editForm.phone} onChange={e => setEditForm({ ...editForm, phone: formatPhone(e.target.value) })} />
            </div>
            <div className="field full">
              <label className="lbl" htmlFor="d-email">E-mail</label>
              <input id="d-email" type="email" value={editForm.email} onChange={e => setEditForm({ ...editForm, email: e.target.value })} />
            </div>
            <div className="field full">
              <label className="lbl" htmlFor="d-addr">Endereço residencial</label>
              <textarea id="d-addr" value={editForm.address} onChange={e => setEditForm({ ...editForm, address: e.target.value })} style={{ minHeight: 80 }} />
            </div>
            <p className="form-sec full">Faturamento e cobrança</p>
            <div className="field">
              <span className="lbl">Ciclo de cobrança</span>
              <div className="seg full" role="group" aria-label="Ciclo de cobrança">
                <button type="button" aria-pressed={editForm.billing_cycle === 'per_session'} onClick={() => setEditForm({ ...editForm, billing_cycle: 'per_session' })}>Por sessão</button>
                <button type="button" aria-pressed={editForm.billing_cycle === 'monthly'} onClick={() => setEditForm({ ...editForm, billing_cycle: 'monthly' })}>Mensal</button>
              </div>
            </div>
            <div className="field">
              <label className="lbl" htmlFor="d-payer">Responsável pelo pagamento</label>
              <input id="d-payer" type="text" value={editForm.payer_name} onChange={e => setEditForm({ ...editForm, payer_name: e.target.value })} placeholder="Nome do responsável (ex: mãe, pai)" />
            </div>
            {editForm.billing_cycle === 'monthly' && (
              <div className="field full pop-in">
                <label className="lbl" htmlFor="d-day">Dia do acerto mensal (1–31)</label>
                <div className="row wrap">
                  <input id="d-day" type="number" min={1} max={31} value={editForm.billing_day} onChange={e => setEditForm({ ...editForm, billing_day: e.target.value })} placeholder="Ex: 5" style={{ width: 120 }} />
                  <span className="t-sm t-muted" style={{ flex: '1 1 240px' }}>O sistema cria lembretes recorrentes na agenda para este dia.</span>
                </div>
              </div>
            )}
          </div>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 20 }}>
            <button type="submit" className="btn-primary" disabled={isSaving}><Save size={18} /> {isSaving ? 'Salvando…' : 'Salvar alterações'}</button>
          </div>
        </form>
      )}

      {showMobileUpload && (
        <Dialog labelledBy="qr-h" onClose={() => setShowMobileUpload(false)}>
          <div className="row between" style={{ alignItems: 'flex-start' }}>
            <div>
              <h2 className="t-h2" id="qr-h">Receber do celular</h2>
              <p className="t-sm t-muted">Aponte a câmera do celular para o código e envie arquivos direto para o prontuário.</p>
            </div>
            <CloseButton onClick={() => setShowMobileUpload(false)} />
          </div>
          <div className="qr-box pop-in">
            {lanInfo?.qrCode ? <img src={lanInfo.qrCode} alt="QR code para envio de arquivos pelo celular" /> : <div style={{ width: 200, height: 200, display: 'grid', placeItems: 'center' }} className="t-muted">Gerando…</div>}
          </div>
          {lanInfo?.url && <p className="t-xs t-muted num" style={{ textAlign: 'center', wordBreak: 'break-all' }}>{lanInfo.url}</p>}
          <p className="tip brand"><Smartphone size={16} />O celular precisa estar na mesma rede Wi-Fi que este computador.</p>
          <button type="button" className="btn-primary" onClick={() => setShowMobileUpload(false)}>Concluir</button>
        </Dialog>
      )}

      {fileToDelete && (
        <Dialog alert labelledBy="fd-h" onClose={() => setFileToDelete(null)}>
          <h2 className="t-h2" id="fd-h">Excluir arquivo?</h2>
          <p className="t-muted">“{fileToDelete.name}” será removido dos documentos deste paciente.</p>
          <div className="row gap-8" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn-quiet" onClick={() => setFileToDelete(null)}>Cancelar</button>
            <button type="button" className="btn-danger" onClick={handleFileDelete}>Excluir</button>
          </div>
        </Dialog>
      )}

      {showAddModal && (
        <Drawer
          id="ns-h"
          eyebrow={patient.name}
          title="Novo agendamento"
          onClose={() => setShowAddModal(false)}
          onSubmit={handleAddSessionFromDetail}
          footer={
            <>
              <button type="button" className="btn-quiet" onClick={() => setShowAddModal(false)}>Cancelar</button>
              <button type="submit" className="btn-primary" disabled={isSaving}>Criar agendamento</button>
            </>
          }
        >
          <div className="form-grid">
            <div className="field">
              <label className="lbl" htmlFor="ns-date">Data</label>
              <input id="ns-date" type="date" value={newSession.date} onChange={e => setNewSession({ ...newSession, date: e.target.value })} required />
            </div>
            <div className="field">
              <label className="lbl" htmlFor="ns-time">Horário</label>
              <input id="ns-time" type="time" value={newSession.time} onChange={e => setNewSession({ ...newSession, time: e.target.value })} required />
            </div>
            <div className="field full">
              <label className="lbl" htmlFor="ns-value">Valor (R$)</label>
              <input id="ns-value" type="text" inputMode="decimal" className="num" value={newSession.payment_value} onChange={e => setNewSession({ ...newSession, payment_value: e.target.value })} placeholder={moneyInput(patient.session_value)} />
            </div>
          </div>
          {isHoliday(newSession.date) && (
            <p className="tip pop-in">Atenção: esta data é feriado ({isHoliday(newSession.date)?.name}).</p>
          )}
          <div className="field">
            <span className="lbl"><Repeat size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Recorrência</span>
            <div className="choices">
              {Object.entries(RECURRENCE_LABEL).map(([key, label]) => (
                <button key={key} type="button" className="choice" aria-pressed={newSession.recurrence === key} onClick={() => setNewSession({ ...newSession, recurrence: key })}>{label}</button>
              ))}
            </div>
          </div>
          <div className="field">
            <label className="lbl" htmlFor="ns-notes">Observações rápidas</label>
            <textarea id="ns-notes" value={newSession.notes} onChange={e => setNewSession({ ...newSession, notes: e.target.value })} placeholder="Ex: primeira consulta, demanda específica…" style={{ minHeight: 84 }} />
          </div>
        </Drawer>
      )}

      {selectedSession && (
        <SessionDialog
          session={{ ...selectedSession, patient_name: selectedSession.patient_name || patient.name } as React.ComponentProps<typeof SessionDialog>['session']}
          onClose={() => setSelectedSession(null)}
          onUpdate={fetchData}
          onOpenDetail={onOpenSession}
        />
      )}
      {toast}
    </div>
  );
};

export default PatientDetail;
