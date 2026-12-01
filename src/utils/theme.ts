// Tema (claro/escuro/sistema) e cor de destaque da interface.

export type ThemePref = 'light' | 'dark' | 'system';

export const ACCENTS = [
  { id: 'musgo', label: 'Musgo', hex: '#0F5135' },
  { id: 'petroleo', label: 'Petróleo', hex: '#0F4F63' },
  { id: 'ameixa', label: 'Ameixa', hex: '#5E2F78' },
  { id: 'grafite', label: 'Grafite', hex: '#26313C' },
] as const;

export type AccentId = (typeof ACCENTS)[number]['id'];

const media = () => window.matchMedia('(prefers-color-scheme: dark)');

export const getThemePref = (): ThemePref => {
  const saved = localStorage.getItem('theme');
  return saved === 'dark' || saved === 'light' ? saved : 'system';
};

export const isDarkNow = (pref: ThemePref = getThemePref()) =>
  pref === 'dark' || (pref === 'system' && media().matches);

export const applyTheme = (pref: ThemePref = getThemePref()) => {
  document.documentElement.classList.toggle('dark', isDarkNow(pref));
};

export const setThemePref = (pref: ThemePref) => {
  if (pref === 'system') localStorage.removeItem('theme');
  else localStorage.setItem('theme', pref);
  applyTheme(pref);
  window.dispatchEvent(new Event('theme-changed'));
};

/** Segue o sistema quando a preferência é "Sistema". */
export const watchSystemTheme = () => {
  const mq = media();
  const onChange = () => {
    if (getThemePref() === 'system') {
      applyTheme('system');
      window.dispatchEvent(new Event('theme-changed'));
    }
  };
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
};

/** Valores antigos (cor hexadecimal livre) voltam para o Musgo. */
export const normalizeAccent = (value?: string | null): AccentId =>
  (ACCENTS.find(a => a.id === value)?.id ?? 'musgo') as AccentId;

export const applyAccent = (value?: string | null) => {
  const id = normalizeAccent(value);
  const root = document.documentElement;
  ACCENTS.forEach(a => root.classList.remove(`acc-${a.id}`));
  if (id !== 'musgo') root.classList.add(`acc-${id}`);
  root.style.removeProperty('--accent-primary');
};
