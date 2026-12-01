import React from 'react';
import Logo from './Logo';

/** Carregamento do banco como uma respiração guiada (4 s inspira, 4 s expira). */
const BreathingLoader: React.FC<{ message?: string }> = ({ message = 'Abrindo seu banco de dados local' }) => (
  <div className="breath-screen" role="status" aria-live="polite">
    <div className="breath" aria-hidden="true">
      <span className="breath-ring" />
      <span className="breath-ring r2" />
      <Logo size={84} />
    </div>
    <p className="breath-txt" aria-hidden="true">
      <span>Inspire…</span>
      <span className="out">Expire…</span>
    </p>
    <p className="t-muted t-sm">{message}</p>
  </div>
);

export default BreathingLoader;
