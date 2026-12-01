import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

// Camadas são renderizadas no <body>: elementos fixos dentro de uma página
// animada (transform) ficariam presos à área de conteúdo.
const toBody = (node: React.ReactNode) => createPortal(node, document.body);

const useEscape = (onClose?: () => void) => {
  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
};

export const CloseButton: React.FC<{ onClick: () => void; label?: string }> = ({ onClick, label = 'Fechar' }) => (
  <button type="button" className="icon-btn sm" aria-label={label} onClick={onClick}>
    <X size={18} />
  </button>
);

interface DialogProps {
  onClose?: () => void;
  labelledBy?: string;
  alert?: boolean;
  wide?: boolean;
  className?: string;
  children: React.ReactNode;
}

/** Diálogo central; no celular vira folha deslizante. */
export const Dialog: React.FC<DialogProps> = ({ onClose, labelledBy, alert, wide, className = '', children }) => {
  useEscape(onClose);
  return toBody(
    <div className="scrim center">
      <div
        className={`dialog ${wide ? 'wide' : ''} ${className}`}
        role={alert ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby={labelledBy}
      >
        {children}
      </div>
    </div>
  );
};

interface DrawerProps {
  onClose: () => void;
  eyebrow?: string;
  title: string;
  id: string;
  footer?: React.ReactNode;
  onSubmit?: (e: React.FormEvent) => void;
  children: React.ReactNode;
}

/** Gaveta lateral para formulários longos; no celular sobe de baixo. */
export const Drawer: React.FC<DrawerProps> = ({ onClose, eyebrow, title, id, footer, onSubmit, children }) => {
  useEscape(onClose);
  const body = (
    <>
      <div className="drawer-h">
        <div>
          {eyebrow && <p className="t-eyebrow">{eyebrow}</p>}
          <h2 className="t-h1" id={id}>{title}</h2>
        </div>
        <CloseButton onClick={onClose} />
      </div>
      <div className="drawer-b">{children}</div>
      {footer && <div className="drawer-f">{footer}</div>}
    </>
  );
  return toBody(
    <div className="scrim">
      {onSubmit ? (
        <form className="drawer" role="dialog" aria-modal="true" aria-labelledby={id} onSubmit={onSubmit}>
          {body}
        </form>
      ) : (
        <div className="drawer" role="dialog" aria-modal="true" aria-labelledby={id}>
          {body}
        </div>
      )}
    </div>
  );
};
