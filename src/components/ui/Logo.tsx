import React from 'react';

interface LogoProps {
  /** "tile": ícone com fundo; "bare": só o símbolo. */
  variant?: 'tile' | 'bare';
  size?: number;
  className?: string;
  title?: string;
}

/** Símbolo do psychdash: a letra psi desenhada como um broto. */
const Logo: React.FC<LogoProps> = ({ variant = 'tile', size = 40, className = '', title }) => (
  <svg
    className={`logo ${variant === 'bare' ? 'bare' : ''} ${className}`}
    viewBox="0 0 40 40"
    width={size}
    height={size}
    style={{ width: size, height: size }}
    role={title ? 'img' : undefined}
    aria-label={title}
    aria-hidden={title ? undefined : true}
  >
    <rect className="logo-tile" width="40" height="40" rx="12" />
    <path className="logo-leaf" d="M20 25C12 25 8 19 8 12c7 0 12 5 12 13z" />
    <path className="logo-leaf r" d="M20 25c8 0 12-6 12-13-7 0-12 5-12 13z" />
    <path className="logo-stem" d="M20 32V17" />
    <circle className="logo-bud" cx="20" cy="11" r="3.8" />
  </svg>
);

export const Wordmark: React.FC<{ size?: number }> = ({ size }) => (
  <span className="brand-name" style={size ? { fontSize: size } : undefined}>
    psych<b>dash</b>
  </span>
);

export default Logo;
