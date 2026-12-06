import React, { useEffect, useRef, useState } from 'react';
import { MessageCircle, RotateCcw } from 'lucide-react';
import { execSQL } from '../../db/db';
import { getWhatsAppSettings } from '../../utils/confirmations';
import { DEFAULT_TEMPLATE, TEMPLATE_FIELDS, buildMessage, type WhatsAppTarget } from '../../utils/whatsapp';

type ShowToast = (message: string, opts?: { type?: 'success' | 'error' }) => void;

const save = (key: string, value: string) =>
  execSQL('INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)', [key, value]);

/** Exemplo fixo para a prévia: uma sessão amanhã às 14h30. */
const sample = () => {
  const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(14, 30, 0, 0);
  return { patient_name: 'Ana Souza', start_time: d.toISOString() };
};

/** Ajustes › Confirmação pelo WhatsApp: texto da mensagem e onde abrir. */
const WhatsAppSection: React.FC<{ showToast: ShowToast }> = ({ showToast }) => {
  const [template, setTemplate] = useState(DEFAULT_TEMPLATE);
  const [target, setTarget] = useState<WhatsAppTarget>('web');
  const saved = useRef(DEFAULT_TEMPLATE);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    getWhatsAppSettings()
      .then((s) => { setTemplate(s.template); saved.current = s.template; setTarget(s.target); })
      .catch(() => { /* banco indisponível: fica o padrão */ });
  }, []);

  const persistTemplate = async (value = template) => {
    const text = value.trim() || DEFAULT_TEMPLATE;
    if (text === saved.current) return;
    saved.current = text;
    setTemplate(text);
    await save('whatsapp_template', text);
    showToast('Mensagem de confirmação salva');
  };

  /** Insere {nome}/{dia}/{hora} onde está o cursor. */
  const insert = (field: string) => {
    const el = area.current;
    const at = el ? el.selectionStart : template.length;
    const end = el ? el.selectionEnd : template.length;
    const next = template.slice(0, at) + field + template.slice(end);
    setTemplate(next);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + field.length, at + field.length); });
  };

  const chooseTarget = async (t: WhatsAppTarget) => {
    setTarget(t);
    await save('whatsapp_target', t);
    showToast(t === 'app' ? 'Abrirá o WhatsApp instalado no computador' : 'Abrirá pelo navegador (WhatsApp Web ou app)');
  };

  return (
    <section className="card rise d4" aria-labelledby="wa-h">
      <div className="sec-h">
        <span className="sec-ico"><MessageCircle size={20} /></span>
        <div><h2 className="t-h2" id="wa-h">Confirmação pelo WhatsApp</h2><p className="desc">A mensagem abre pronta; você revisa e envia.</p></div>
      </div>

      <div className="field">
        <label className="lbl" htmlFor="wa-text">Mensagem</label>
        <textarea
          id="wa-text"
          ref={area}
          value={template}
          onChange={(e) => setTemplate(e.target.value)}
          onBlur={() => persistTemplate()}
          style={{ minHeight: 96 }}
        />
        <div className="wa-fields" aria-label="Campos da mensagem">
          {TEMPLATE_FIELDS.map(([field, hint]) => (
            <button key={field} type="button" className="wa-field" onMouseDown={(e) => e.preventDefault()} onClick={() => insert(field)} title={`Insere o ${hint}`}>
              {field}
            </button>
          ))}
          {template.trim() !== DEFAULT_TEMPLATE && (
            <button type="button" className="btn-quiet btn-sm" onClick={() => { setTemplate(DEFAULT_TEMPLATE); persistTemplate(DEFAULT_TEMPLATE); }}>
              <RotateCcw size={14} /> Texto padrão
            </button>
          )}
        </div>
      </div>

      <div className="wa-preview" aria-label="Prévia da mensagem">
        <p className="wa-bubble">{buildMessage(template, sample())}</p>
      </div>

      <div className="set-row">
        <div><p className="strong">Abrir em</p><p className="desc">Se o WhatsApp não estiver instalado, use o navegador.</p></div>
        <div className="seg" role="group" aria-label="Abrir o WhatsApp em">
          <button type="button" aria-pressed={target === 'web'} onClick={() => chooseTarget('web')}>Navegador</button>
          <button type="button" aria-pressed={target === 'app'} onClick={() => chooseTarget('app')}>Aplicativo</button>
        </div>
      </div>
    </section>
  );
};

export default WhatsAppSection;
