import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Sparkles } from 'lucide-react';
import type { UpdateStatus } from '../types/electron';

/** Aviso discreto quando uma nova versão já foi baixada pelo app desktop. */
const UpdateNotice = () => {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => window.electronAPI?.onUpdateStatus?.(setStatus), []);

  if (!status || status.state !== 'ready' || dismissed) return null;

  return createPortal(
    <div className="toast" role="status" style={{ bottom: 84 }}>
      <Sparkles size={18} />
      <span>Versão {status.version} pronta para instalar</span>
      <button type="button" onClick={() => window.electronAPI?.installUpdate?.()}>Reiniciar agora</button>
      <button type="button" onClick={() => setDismissed(true)} aria-label="Instalar depois">Depois</button>
    </div>,
    document.body
  );
};

export default UpdateNotice;
