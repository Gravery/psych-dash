import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, AlertTriangle } from 'lucide-react';

interface ToastState {
  id: number;
  message: string;
  type: 'success' | 'error';
  onUndo?: () => void;
}

/** Aviso flutuante com "Desfazer" opcional. */
export const useToast = () => {
  const [toast, setToast] = useState<ToastState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const showToast = useCallback((message: string, opts: { type?: 'success' | 'error'; onUndo?: () => void } = {}) => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ id: Date.now(), message, type: opts.type || 'success', onUndo: opts.onUndo });
    timer.current = setTimeout(() => setToast(null), opts.onUndo ? 7000 : 3400);
  }, []);

  // Renderizado no <body>: animações de página não podem "prender" o aviso fixo.
  const node = toast ? createPortal(
    <div key={toast.id} className={`toast ${toast.type === 'error' ? 'error' : ''}`} role="status" aria-live="polite">
      {toast.type === 'error' ? <AlertTriangle size={18} /> : <Check size={18} />}
      <span>{toast.message}</span>
      {toast.onUndo && (
        <button
          type="button"
          onClick={() => {
            toast.onUndo?.();
            setToast(null);
          }}
        >
          Desfazer
        </button>
      )}
    </div>,
    document.body
  ) : null;

  return { toast: node, showToast };
};
