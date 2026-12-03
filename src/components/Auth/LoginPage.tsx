import React, { useState, useEffect } from 'react';
import { hashPassword, verifyPassword, getStoredPassword, setStoredPassword, setAuthenticated, getDBPassword, saveDBPassword } from '../../utils/auth';
import { Eye, EyeOff, ArrowRight, Lock, Monitor, WifiOff, ShieldCheck, AlertTriangle, Check } from 'lucide-react';
import Logo, { Wordmark } from '../ui/Logo';
import ThemeToggle from '../ThemeToggle';
import './login.css';

interface LoginPageProps {
  onLogin: () => void;
}

const strengthOf = (p: string) => {
  if (!p) return 0;
  let s = 0;
  if (p.length >= 4) s++;
  if (p.length >= 8) s++;
  if (/\d/.test(p)) s++;
  if (/[^A-Za-z0-9]/.test(p) || /[A-Z]/.test(p)) s++;
  return s;
};

const STRENGTH = ['digite uma senha', 'fraca', 'razoável', 'boa', 'forte'];

const LoginPage: React.FC<LoginPageProps> = ({ onLogin }) => {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isFirstTime, setIsFirstTime] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [errorKey, setErrorKey] = useState(0);

  useEffect(() => {
    const checkPassword = async () => {
      setIsLoading(true);
      const localPwd = getStoredPassword();
      const dbPwd = await getDBPassword();

      if (!localPwd && !dbPwd) {
        setIsFirstTime(true);
      } else {
        setIsFirstTime(false);
        // Sincronizar local se existir no DB
        if (dbPwd && !localPwd) {
          setStoredPassword(dbPwd);
        }
      }
      setIsLoading(false);
    };

    checkPassword();
  }, []);

  const fail = (msg: string) => {
    setError(msg);
    setErrorKey(k => k + 1);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (isFirstTime) {
      if (password !== confirmPassword) {
        fail('As senhas não coincidem.');
        return;
      }
      if (password.length < 4) {
        fail('A senha deve ter pelo menos 4 caracteres.');
        return;
      }
      const hashed = await hashPassword(password);
      setStoredPassword(hashed);
      await saveDBPassword(hashed); // Salvar também no banco
      setAuthenticated(true);
      onLogin();
    } else {
      // O banco é a fonte principal; o localStorage é só uma cópia.
      const stored = (await getDBPassword()) || getStoredPassword();
      const { ok, needsUpgrade } = await verifyPassword(password, stored);
      if (ok) {
        if (needsUpgrade) {
          // Converte a senha antiga (SHA-256 com salt fixo) para PBKDF2 com salt aleatório.
          const upgraded = await hashPassword(password);
          setStoredPassword(upgraded);
          await saveDBPassword(upgraded);
        }
        setAuthenticated(true);
        onLogin();
      } else {
        fail('Senha incorreta. Tente de novo com calma.');
      }
    }
  };

  const strength = strengthOf(password);
  const match = confirmPassword.length > 0 && password === confirmPassword;

  return (
    <main className="login">
      <section className="login-art" aria-label="Sobre o Psychdash">
        <svg className="login-deco" viewBox="0 0 40 40" aria-hidden="true">
          <path d="M20 25C12 25 8 19 8 12c7 0 12 5 12 13z" />
          <path d="M20 25c8 0 12-6 12-13-7 0-12 5-12 13z" />
          <path className="stem" d="M20 38V17" />
          <circle cx="20" cy="11" r="3.8" />
        </svg>
        <div className="row" style={{ gap: 12, position: 'relative' }}>
          <Logo size={44} />
          <Wordmark size={24} />
        </div>
        <div style={{ position: 'relative' }}>
          <p className="login-big rise d2">Seu consultório,<br /><em>em paz.</em></p>
          <ul className="login-promises">
            <li className="rise d4"><Monitor size={20} strokeWidth={1.8} />Prontuários guardados só neste computador</li>
            <li className="rise d5"><WifiOff size={20} strokeWidth={1.8} />Funciona sem internet, do início ao fim</li>
            <li className="rise d6"><ShieldCheck size={20} strokeWidth={1.8} />Senha protegida por hash, nunca em texto puro</li>
          </ul>
        </div>
        <p className="login-foot">Psychdash · feito para psicólogas e psicólogos</p>
      </section>

      <section className="login-form-wrap">
        <div className="login-corner"><ThemeToggle /></div>

        {isLoading ? (
          <div className="login-spinner" role="status" aria-label="Carregando" />
        ) : (
          <form className="login-card" onSubmit={handleSubmit}>
            <p className="t-eyebrow rise">{isFirstTime ? 'Primeiro acesso' : 'Acesso restrito'}</p>
            <h1 className="t-hero rise d1">{isFirstTime ? 'Crie a chave do seu consultório.' : 'Que bom te ver de novo.'}</h1>
            <p className="t-muted rise d2">
              {isFirstTime
                ? 'Ela protege os dados dos seus pacientes. Escolha algo que só você saiba.'
                : 'Digite sua senha para abrir o consultório.'}
            </p>

            <div className="field rise d3">
              <label className="lbl" htmlFor="pw">Senha</label>
              <div className="pw-wrap">
                <input
                  id="pw"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={e => { setPassword(e.target.value); setError(''); }}
                  placeholder={isFirstTime ? 'Mínimo de 4 caracteres' : 'Sua senha'}
                  autoComplete={isFirstTime ? 'new-password' : 'current-password'}
                  autoFocus
                  required
                />
                <button
                  type="button"
                  className="pw-eye"
                  onClick={() => setShowPassword(s => !s)}
                  aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              {isFirstTime && (
                <>
                  <div className="meter" data-lvl={strength} aria-hidden="true">
                    {[1, 2, 3, 4].map(n => <span key={n} className={`mtr ${n <= strength ? 'on' : ''}`} />)}
                  </div>
                  <p className="t-xs t-muted">Força: <b>{STRENGTH[strength]}</b></p>
                </>
              )}
            </div>

            {isFirstTime && (
              <div className="field rise d4">
                <label className="lbl" htmlFor="pw2">Confirmar senha</label>
                <input
                  id="pw2"
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={e => { setConfirmPassword(e.target.value); setError(''); }}
                  placeholder="Digite de novo"
                  autoComplete="new-password"
                  required
                />
                {match && <p className="hint ok pop-in"><Check size={16} />As senhas coincidem</p>}
                {confirmPassword.length > 0 && !match && <p className="hint no">As senhas ainda não coincidem</p>}
              </div>
            )}

            {error && (
              <p key={errorKey} className="err" role="alert"><AlertTriangle size={16} />{error}</p>
            )}

            {isFirstTime && (
              <div className="notice rise d5">
                <ShieldCheck size={20} />
                <p>
                  <b>Aviso de privacidade.</b> Seus dados ficam armazenados somente neste dispositivo. Você é responsável pela
                  segurança física e lógica dele e pelos backups periódicos, feitos pela ferramenta de exportação.
                </p>
              </div>
            )}

            <button type="submit" className="btn-primary btn-block rise d5">
              {isFirstTime ? 'Criar acesso' : 'Entrar'} <ArrowRight size={18} className="go" />
            </button>

            {!isFirstTime && (
              <p className="row gap-8 t-xs t-muted rise d6"><Lock size={14} />Seus dados estão protegidos localmente.</p>
            )}
          </form>
        )}
      </section>
    </main>
  );
};

export default LoginPage;
