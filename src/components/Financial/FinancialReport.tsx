import React, { useState, useEffect, useMemo } from 'react';
import { Download, FileSpreadsheet, ChevronLeft, ChevronRight } from 'lucide-react';
import { querySQL } from '../../db/db';
import Avatar from '../ui/Avatar';
import { useToast } from '../ui/Toast';
import { METHOD_LABEL, PAYMENT_LABEL, STATUS_LABEL, brl, paymentKey, plural, statusKey } from '../../utils/format';
import './reports.css';
import type { Row } from '../../types/models';

const months = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
];

const niceMax = (v: number) => {
  if (v <= 0) return 1000;
  const mag = Math.pow(10, Math.floor(Math.log10(v)));
  const steps = [1, 2, 2.5, 5, 10];
  const n = steps.find(s => s * mag >= v) || 10;
  return n * mag;
};

const short = (v: number) => (v >= 1000 ? `R$ ${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : `R$ ${Math.round(v)}`);

const FinancialReport: React.FC = () => {
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [reportData, setReportData] = useState<Row[]>([]);
  const [summary, setSummary] = useState({ total: 0, paid: 0, pending: 0 });
  const [chartData, setChartData] = useState<{ y: number; m: number; total: number; paid: number }[]>([]);
  const [filter, setFilter] = useState<'all' | 'paid' | 'pending'>('all');
  const [showAll, setShowAll] = useState(false);
  const { toast, showToast } = useToast();

  const fetchReportData = async () => {
    const startOfMonth = new Date(selectedYear, selectedMonth, 1).toISOString();
    const endOfMonth = new Date(selectedYear, selectedMonth + 1, 0, 23, 59, 59).toISOString();
    const historyStart = new Date(selectedYear, selectedMonth - 5, 1).toISOString();

    try {
      const [result, historyResult] = await Promise.all([
        querySQL(
          `SELECT s.*, p.name as patient_name
           FROM sessions s
           JOIN patients p ON s.patient_id = p.id
           WHERE s.start_time BETWEEN ? AND ?
           AND s.deleted_at IS NULL
           ORDER BY s.start_time ASC`,
          [startOfMonth, endOfMonth]
        ),
        querySQL(
          `SELECT
             strftime('%m', s.start_time) as month_num,
             strftime('%Y', s.start_time) as year_val,
             SUM(CASE WHEN s.status != 'cancelled' THEN s.payment_value ELSE 0 END) as total_val,
             SUM(CASE WHEN s.status != 'cancelled' AND s.payment_status = 'paid' THEN s.payment_value ELSE 0 END) as paid_val
           FROM sessions s
           WHERE s.deleted_at IS NULL
           AND (s.type IS NULL OR s.type = 'session')
           AND s.start_time BETWEEN ? AND ?
           GROUP BY year_val, month_num
           ORDER BY year_val ASC, month_num ASC`,
          [historyStart, endOfMonth]
        )
      ]);

      const data = result || [];
      setReportData(data);

      const total = data.filter((s: Row) => s.status !== 'cancelled').reduce((acc: number, s: Row) => acc + (s.payment_value || 0), 0);
      const paid = data.filter((s: Row) => s.status !== 'cancelled' && s.payment_status === 'paid').reduce((acc: number, s: Row) => acc + (s.payment_value || 0), 0);
      setSummary({ total, paid, pending: total - paid });

      // Últimos 6 meses até o mês escolhido, inclusive os sem sessões
      const series = Array.from({ length: 6 }, (_, i) => {
        const d = new Date(selectedYear, selectedMonth - 5 + i, 1);
        const row = (historyResult || []).find((h: Row) => parseInt(h.year_val) === d.getFullYear() && parseInt(h.month_num) === d.getMonth() + 1);
        return { y: d.getFullYear(), m: d.getMonth(), total: row?.total_val || 0, paid: row?.paid_val || 0 };
      });
      setChartData(series);
    } catch (err) {
      console.error('Error fetching report data:', err);
    }
  };

  useEffect(() => {
    fetchReportData();
  }, [selectedMonth, selectedYear]);

  const selectMonth = (year: number, month: number) => {
    setSelectedMonth(month);
    setSelectedYear(year);
    setShowAll(false);
  };

  const shift = (delta: number) => {
    const d = new Date(selectedYear, selectedMonth + delta, 1);
    selectMonth(d.getFullYear(), d.getMonth());
  };

  const getStatusLabel = (status: string) => STATUS_LABEL[statusKey(status)];

  const handleExportPDF = async () => {
    const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]); // carregados só ao gerar o PDF
    const doc = new jsPDF();
    doc.setFontSize(20);
    doc.setTextColor(15, 81, 53);
    doc.text(`Relatório Financeiro Mensal - ${months[selectedMonth]} / ${selectedYear}`, 20, 20);

    doc.setTextColor(0);
    doc.setFontSize(12);
    doc.text(`Faturamento Esperado: R$ ${summary.total.toFixed(2)}`, 20, 30);
    doc.text(`Total Recebido: R$ ${summary.paid.toFixed(2)}`, 20, 37);
    doc.text(`Pendente: R$ ${summary.pending.toFixed(2)}`, 20, 44);

    const tableData = reportData.map(s => [
      new Date(s.start_time).toLocaleDateString('pt-BR'),
      s.patient_name,
      getStatusLabel(s.status),
      s.payment_status === 'paid' ? 'Pago' : 'Pendente',
      `R$ ${(s.payment_value || 0).toFixed(2)}`
    ]);

    autoTable(doc, {
      startY: 55,
      head: [['Data', 'Paciente', 'Status Sessão', 'Status Pagto', 'Valor']],
      body: tableData,
      theme: 'grid',
      headStyles: { fillColor: [15, 81, 53] }
    });

    doc.save(`Relatorio_Financeiro_${months[selectedMonth]}_${selectedYear}.pdf`);
    showToast(`Relatório de ${months[selectedMonth].toLowerCase()} exportado em PDF`);
  };

  const handleExportCSV = () => {
    if (!reportData.length) {
      showToast('Nenhuma sessão neste período.', { type: 'error' });
      return;
    }
    const csv = 'Data,Paciente,Status,Pagamento,Meio,Valor\n' + reportData.map(s => [
      new Date(s.start_time).toLocaleString('pt-BR'),
      `"${(s.patient_name || '').replace(/"/g, '""')}"`,
      getStatusLabel(s.status),
      PAYMENT_LABEL[paymentKey(s.payment_status)],
      METHOD_LABEL[s.payment_method] || '',
      (s.payment_value || 0).toFixed(2),
    ].join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Sessoes_${months[selectedMonth]}_${selectedYear}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Sessões do período exportadas em CSV');
  };

  const attendance = useMemo(() => {
    const done = reportData.filter(s => s.status === 'completed').length;
    const missed = reportData.filter(s => s.status === 'missed').length;
    const cancelled = reportData.filter(s => s.status === 'cancelled').length;
    return { done, missed, cancelled, pct: done + missed > 0 ? Math.round((done / (done + missed)) * 100) : null };
  }, [reportData]);

  const methods = useMemo(() => {
    const paid = reportData.filter(s => s.status !== 'cancelled' && s.payment_status === 'paid');
    const total = paid.reduce((acc, s) => acc + (s.payment_value || 0), 0);
    const groups: Record<string, number> = {};
    paid.forEach(s => {
      const k = METHOD_LABEL[s.payment_method] ? s.payment_method : 'outro';
      groups[k] = (groups[k] || 0) + (s.payment_value || 0);
    });
    return Object.entries(groups)
      .map(([k, v]) => ({ key: k, label: METHOD_LABEL[k] || 'Não informado', value: v, pct: total ? v / total : 0 }))
      .sort((a, b) => b.value - a.value);
  }, [reportData]);

  const max = niceMax(Math.max(0, ...chartData.map(c => Math.max(c.total, c.paid))));
  const filtered = reportData.filter(s => filter === 'all' || (filter === 'paid' ? s.payment_status === 'paid' : s.payment_status !== 'paid'));
  const rows = showAll ? filtered : filtered.slice(0, 10);
  const pct = summary.total ? Math.round((summary.paid / summary.total) * 100) : 0;
  const isCurrent = selectedMonth === new Date().getMonth() && selectedYear === new Date().getFullYear();

  return (
    <div>
      <header className="ph">
        <div className="col gap-8">
          <p className="t-eyebrow rise">Financeiro</p>
          <h1 className="t-hero rise d1">Relatórios</h1>
          <p className="t-muted rise d2">Acompanhe o faturamento mensal, o que entrou e o que ainda falta receber.</p>
        </div>
        <div className="ph-actions rise d3">
          <div className="period" role="group" aria-label="Período">
            <button type="button" className="icon-btn" aria-label="Mês anterior" onClick={() => shift(-1)}><ChevronLeft size={20} /></button>
            <b aria-live="polite">{months[selectedMonth]} {selectedYear}</b>
            <button type="button" className="icon-btn" aria-label="Próximo mês" onClick={() => shift(1)}><ChevronRight size={20} /></button>
          </div>
          <button type="button" className="btn-ghost" onClick={handleExportCSV}><FileSpreadsheet size={18} /> CSV</button>
          <button type="button" className="btn-primary" onClick={handleExportPDF}><Download size={18} /> Exportar PDF</button>
        </div>
      </header>

      <section className="kpis" style={{ marginBottom: 20 }} aria-label="Resumo do período">
        <div className="card rkpi rise d2">
          <p className="t-eyebrow">Total esperado</p>
          <p className="t-kpi">{brl(summary.total, false)}</p>
          <p className="t-sm t-muted">{plural(reportData.filter(s => s.status !== 'cancelled').length, 'sessão no mês', 'sessões no mês')}</p>
        </div>
        <div className="card rkpi rise d3">
          <p className="t-eyebrow">Total recebido</p>
          <p className="t-kpi" style={{ color: 'var(--brand-text)' }}>{brl(summary.paid, false)}</p>
          <div className="prog"><span style={{ width: `${pct}%` }} /></div>
          <p className="t-sm t-muted">{pct}% do esperado</p>
        </div>
        <div className="card rkpi rise d4">
          <p className="t-eyebrow">{isCurrent ? 'A receber' : 'Pendente'}</p>
          <p className="t-kpi" style={{ color: summary.pending > 0 ? 'var(--pop-text)' : 'var(--ink)' }}>{brl(summary.pending, false)}</p>
          <p className="t-sm t-muted">{isCurrent ? 'mês em andamento' : summary.pending > 0 ? 'inclui sessões ainda não pagas' : 'tudo recebido'}</p>
        </div>
        <div className="card rkpi rise d5">
          <p className="t-eyebrow">Comparecimento</p>
          <p className="t-kpi">{attendance.pct === null ? '—' : `${attendance.pct}%`}</p>
          <p className="t-sm t-muted">{plural(attendance.done, 'realizada', 'realizadas')} · {plural(attendance.missed, 'falta', 'faltas')} · {plural(attendance.cancelled, 'cancelada', 'canceladas')}</p>
        </div>
      </section>

      <div className="split">
        <section className="card rise d4" aria-labelledby="ch-h">
          <div className="card-h">
            <div>
              <h2 className="t-h2" id="ch-h">Evolução de ganhos</h2>
              <p className="t-sm t-muted">Últimos 6 meses · toque numa barra para ver o mês</p>
            </div>
            <div className="ch-legend"><span><i className="lg-rec" />Recebido</span><span><i className="lg-exp" />Esperado</span></div>
          </div>
          <div className="chart">
            <div className="ch-grid" aria-hidden="true">
              {[1, 0.75, 0.5, 0.25, 0].map(f => <div key={f}><span>{short(max * f)}</span></div>)}
            </div>
            <div className="ch-cols">
              {chartData.map((c, i) => {
                const on = c.m === selectedMonth && c.y === selectedYear;
                const label = new Date(c.y, c.m, 1).toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
                return (
                  <button
                    key={`${c.y}-${c.m}`}
                    type="button"
                    className={`ch-col ${on ? 'on' : ''}`}
                    aria-pressed={on}
                    aria-label={`${months[c.m]} de ${c.y}: recebido ${brl(c.paid)} de ${brl(c.total)} esperados`}
                    onClick={() => selectMonth(c.y, c.m)}
                  >
                    <span className="ch-bars">
                      <span className="ch-exp" style={{ height: `${(c.total / max) * 100}%` }} />
                      <span className={`ch-rec d${i + 1}`} style={{ height: `${Math.max(c.paid ? 2 : 0, (c.paid / max) * 100)}%` }} />
                    </span>
                    <span className="ch-tip"><b>{months[c.m]} {c.y}</b>Recebido {brl(c.paid)}<br />Esperado {brl(c.total)}</span>
                    <span className="ch-lbl">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <section className="card rise d5" aria-labelledby="mt-h">
          <h2 className="t-h2" id="mt-h">Como você recebe</h2>
          <p className="t-sm t-muted">{months[selectedMonth]} · por meio de pagamento</p>
          {methods.length === 0 ? (
            <p className="t-sm t-muted" style={{ marginTop: 16 }}>Nenhum pagamento registrado neste mês.</p>
          ) : (
            <>
              <div className="stackbar" aria-hidden="true">
                {methods.map(m => <span key={m.key} className={`m-${m.key}`} style={{ width: `${m.pct * 100}%` }} />)}
              </div>
              {methods.map(m => (
                <div className="mrow" key={m.key}>
                  <i className={`m-${m.key}`} />
                  <span className="grow strong">{m.label}</span>
                  <span className="t-sm t-muted num">{Math.round(m.pct * 100)}%</span>
                  <b className="num" style={{ minWidth: 96, textAlign: 'right' }}>{brl(m.value)}</b>
                </div>
              ))}
            </>
          )}
        </section>
      </div>

      <div className="tbl-h">
        <div>
          <h2 className="t-h2">Sessões do período</h2>
          <p className="t-sm t-muted">{months[selectedMonth]} de {selectedYear} · {filtered.length} {filtered.length === 1 ? 'sessão' : 'sessões'}</p>
        </div>
        <div className="seg" role="group" aria-label="Filtrar pagamento">
          <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>Todas</button>
          <button type="button" aria-pressed={filter === 'paid'} onClick={() => setFilter('paid')}>Pagas</button>
          <button type="button" aria-pressed={filter === 'pending'} onClick={() => setFilter('pending')}>Pendentes</button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="card empty"><p>Nenhuma sessão {filter === 'paid' ? 'paga' : filter === 'pending' ? 'pendente' : ''} neste período.</p></div>
      ) : (
        <div className="tbl-wrap rise">
          <table className="tbl">
            <thead><tr><th>Data</th><th>Paciente</th><th>Sessão</th><th>Pagamento</th><th>Meio</th><th className="r">Valor</th></tr></thead>
            <tbody>
              {rows.map(s => {
                const st = statusKey(s.status);
                const pg = paymentKey(s.payment_status);
                return (
                  <tr key={s.id}>
                    <td className="num strong">{new Date(s.start_time).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                    <td><div className="row gap-8"><Avatar name={s.patient_name} size="sm" />{s.patient_name}</div></td>
                    <td><span className={`chip s-${st}`}>{STATUS_LABEL[st]}</span></td>
                    <td><span className={`chip p-${pg}`}>{PAYMENT_LABEL[pg]}</span></td>
                    <td className="t-muted">{METHOD_LABEL[s.payment_method] || '—'}</td>
                    <td className="r num strong">{brl(s.payment_value)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {!showAll && filtered.length > 10 && (
        <div className="row" style={{ justifyContent: 'center', marginTop: 14 }}>
          <button type="button" className="btn-ghost" onClick={() => setShowAll(true)}>Ver todas as {filtered.length} sessões</button>
        </div>
      )}
      {toast}
    </div>
  );
};

export default FinancialReport;
