import React, { useEffect, useState } from 'react';
import { Sun, Moon } from 'lucide-react';
import { isDarkNow, setThemePref } from '../utils/theme';

const ThemeToggle: React.FC = () => {
  const [isDark, setIsDark] = useState(() => isDarkNow());

  useEffect(() => {
    const sync = () => setIsDark(isDarkNow());
    window.addEventListener('theme-changed', sync);
    return () => window.removeEventListener('theme-changed', sync);
  }, []);

  return (
    <button
      type="button"
      className="icon-btn theme-toggle"
      onClick={() => setThemePref(isDark ? 'light' : 'dark')}
      aria-label={isDark ? 'Mudar para o tema claro' : 'Mudar para o tema escuro'}
      title={isDark ? 'Tema claro' : 'Tema escuro'}
    >
      {isDark ? <Sun key="sun" size={20} /> : <Moon key="moon" size={20} />}
    </button>
  );
};

export default ThemeToggle;
