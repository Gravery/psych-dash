import React, { useEffect } from 'react';
import { ArrowRight, Sparkles } from 'lucide-react';
import { execSQL } from '../../db/db';
import { CHANGELOG } from '../../data/changelog';
import { compareVersions } from '../../utils/whatsNew';
import './whats-new.css';

interface Props {
  /** Versão instalada. */
  version: string;
  /** Última versão vista antes desta abertura: o que for mais novo ganha o selo "novo". */
  seenBefore: string | null;
  onNavigate: (tab: string) => void;
}

/** Aba "Novidades": abre sozinha depois de uma atualização e fica em Ajustes › Sistema. */
const WhatsNewPage: React.FC<Props> = ({ version, seenBefore, onNavigate }) => {
  const releases = CHANGELOG.filter((r) => !version || compareVersions(r.version, version) <= 0);
  const [latest, ...older] = releases.length ? releases : CHANGELOG;
  const isNew = (v: string) => !seenBefore || compareVersions(v, seenBefore) > 0;

  // Abrir a aba conta como "visto": não abre de novo sozinha nesta versão.
  useEffect(() => {
    if (version) execSQL('INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)', ['last_seen_version', version]).catch(() => {});
  }, [version]);

  return (
    <div>
      <header className="ph">
        <div className="col gap-8">
          <p className="t-eyebrow rise">Novidades · versão {latest.version}</p>
          <h1 className="t-hero rise d1">{latest.title}.</h1>
          <p className="t-muted rise d2" style={{ maxWidth: 620, fontSize: 16 }}>
            {isNew(latest.version) ? 'O Psychdash foi atualizado. Veja o que chegou para o seu dia a dia.' : `Publicada em ${latest.when}.`}
          </p>
        </div>
        <div className="ph-actions rise d3">
          <button type="button" className="btn-primary" onClick={() => onNavigate('dashboard')}>
            Ir para o Início <ArrowRight size={18} />
          </button>
        </div>
      </header>

      <div className="wn-grid">
        {latest.items.map((item, i) => {
          const Icon = item.icon;
          return (
            <article key={item.title} className={`card wn-card rise d${Math.min(i + 2, 6)}`}>
              <span className="wn-ico"><Icon size={22} /></span>
              <h2 className="t-h2">{item.title}</h2>
              <p className="t-muted">{item.text}</p>
              {item.action && (
                <button type="button" className="link wn-act" onClick={() => onNavigate(item.action!.tab)}>
                  {item.action.label} <ArrowRight size={16} />
                </button>
              )}
            </article>
          );
        })}
      </div>

      {older.length > 0 && (
        <section className="wn-older rise d5" aria-labelledby="wn-older-h">
          <h2 className="t-h2" id="wn-older-h">Versões anteriores</h2>
          {older.map((r) => (
            <details key={r.version} className="card wn-rel" open={isNew(r.version)}>
              <summary>
                <span className="wn-ver num">{r.version}</span>
                <span className="grow strong">{r.title}</span>
                {isNew(r.version) && <span className="chip s-completed"><Sparkles size={13} /> novo</span>}
                <span className="t-xs t-muted">{r.when}</span>
              </summary>
              <ul>
                {r.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.title}>
                      <Icon size={18} />
                      <span><b>{item.title}.</b> {item.text}</span>
                    </li>
                  );
                })}
              </ul>
            </details>
          ))}
        </section>
      )}
    </div>
  );
};

export default WhatsNewPage;
