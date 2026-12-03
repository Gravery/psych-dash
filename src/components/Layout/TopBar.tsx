import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Plus } from 'lucide-react';
import { querySQL } from '../../db/db';
import Logo, { Wordmark } from '../ui/Logo';
import Avatar from '../ui/Avatar';
import ThemeToggle from '../ThemeToggle';

interface TopBarProps {
  onHome: () => void;
  onSelectPatient: (id: string) => void;
  onNewSession: () => void;
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Barra superior: busca rápida de pacientes (Ctrl+K), tema e nova sessão. */
const TopBar: React.FC<TopBarProps> = ({ onHome, onSelectPatient, onNewSession }) => {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [patients, setPatients] = useState<{ id: string; name: string; status: string }[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const loadedAt = useRef(0);

  const loadPatients = async () => {
    if (Date.now() - loadedAt.current < 30000) return;
    try {
      const rows = await querySQL<{ id: string; name: string; status: string }>('SELECT id, name, status FROM patients WHERE deleted_at IS NULL ORDER BY name ASC');
      setPatients(rows || []);
      loadedAt.current = Date.now();
    } catch (err) {
      console.error('Erro ao carregar pacientes para busca:', err);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const results = useMemo(() => {
    const q = norm(query.trim());
    if (!q) return [];
    return patients.filter(p => norm(p.name).includes(q)).slice(0, 6);
  }, [query, patients]);

  const choose = (id: string) => {
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
    onSelectPatient(id);
  };

  return (
    <header className="top">
      <button type="button" className="mbrand" onClick={onHome} aria-label="Psychdash, início">
        <Logo size={36} />
        <Wordmark />
      </button>

      <div className="search-wrap">
        <label className="search">
          <Search size={18} strokeWidth={1.8} />
          <span className="sr">Buscar paciente</span>
          <input
            ref={inputRef}
            type="search"
            placeholder="Buscar paciente…"
            value={query}
            onFocus={() => { loadPatients(); setOpen(true); }}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onChange={e => { setQuery(e.target.value); setActive(0); setOpen(true); }}
            onKeyDown={e => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(a + 1, results.length - 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
              if (e.key === 'Enter' && results[active]) choose(results[active].id);
              if (e.key === 'Escape') { setQuery(''); inputRef.current?.blur(); }
            }}
            aria-expanded={open && results.length > 0}
            aria-controls="search-results"
            role="combobox"
            autoComplete="off"
          />
          <span className="kbd">Ctrl K</span>
        </label>
        {open && query.trim() && (
          <div className="search-results" id="search-results" role="listbox">
            {results.length === 0 ? (
              <p className="t-sm t-muted" style={{ padding: '12px 14px' }}>Nenhum paciente com “{query.trim()}”.</p>
            ) : (
              results.map((p, i) => (
                <button
                  key={p.id}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  data-active={i === active}
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => choose(p.id)}
                >
                  <Avatar name={p.name} size="sm" />
                  <span className="grow strong ellipsis">{p.name}</span>
                  {p.status !== 'active' && <span className="chip plain">Inativo</span>}
                </button>
              ))
            )}
          </div>
        )}
      </div>

      <div className="top-actions">
        <ThemeToggle />
        <button type="button" className="btn-primary" onClick={onNewSession} aria-label="Nova sessão">
          <Plus size={18} />
          <span className="hide-sm">Nova sessão</span>
        </button>
      </div>
    </header>
  );
};

export default TopBar;
