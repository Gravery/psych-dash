import React, { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import LoginPage from './components/Auth/LoginPage.tsx';
import Sidebar from './components/Layout/Sidebar.tsx';
import TopBar from './components/Layout/TopBar.tsx';
import Dashboard from './components/Dashboard/Home.tsx';
import PatientsList from './components/Patients/List.tsx';
import PatientDetail from './components/Patients/Detail.tsx';
import CalendarView from './components/Calendar/CalendarView.tsx';
import SessionDetail from './components/Calendar/SessionDetail.tsx';
import FinancialReport from './components/Financial/FinancialReport.tsx';
import UpdateNotice from './components/UpdateNotice.tsx';
import SettingsPage from './components/Settings/SettingsPage.tsx';
import OnboardingModal from './components/Settings/OnboardingModal.tsx';
import WhatsNewPage from './components/WhatsNew/WhatsNewPage.tsx';
import BreathingLoader from './components/ui/BreathingLoader.tsx';
import { initDB, querySQL, execSQL } from './db/db';
import { isAuthenticated } from './utils/auth';
import { useNotifications } from './hooks/useNotifications';
import { applyAccent, applyTheme, watchSystemTheme } from './utils/theme';
import { invalidateCalendarCache } from './utils/calendarCache';
import { CHANGELOG } from './data/changelog';
import { pendingReleases } from './utils/whatsNew';

/** Versão instalada: a do Electron (package.json do instalador) ou a embutida no build web. */
async function currentVersion(): Promise<string> {
  try {
    const v = await window.electronAPI?.appVersion?.();
    if (v) return v;
  } catch { /* segue para a versão do build */ }
  return typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '';
}

// Painel de diagnóstico só no desenvolvimento (no app instalado ele guardava todo log em memória).
const ErrorLogger = import.meta.env.DEV ? lazy(() => import('./components/ErrorLogger.tsx')) : null;

/** Abas que pertencem a uma seção do menu. */
const NAV_OF: Record<string, string> = {
  'patient-detail': 'patients',
  'session-detail': 'calendar',
  news: 'settings',
};

const App: React.FC = () => {
  const [isLoggedIn, setIsLoggedIn] = useState(isAuthenticated());
  const [activeTab, setActiveTab] = useState('dashboard');
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [sessionBackTab, setSessionBackTab] = useState('dashboard');
  const [intent, setIntent] = useState<string | null>(null);
  const [isDBReady, setIsDBReady] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  // Versão instalada e a última cuja aba "Novidades" já foi vista (antes desta abertura).
  const [news, setNews] = useState<{ version: string; seenBefore: string | null }>({ version: '', seenBefore: null });

  // Ativar monitor de notificações
  useNotifications();

  useEffect(() => {
    applyTheme();
    return watchSystemTheme();
  }, []);

  useEffect(() => {
    if (!isLoggedIn) return;
    const startedAt = Date.now();
    initDB().then(async () => {
      try {
        const mode = await querySQL("SELECT value FROM config WHERE key = 'execution_mode'");
        const firstRun = !mode || mode.length === 0;
        if (firstRun) setShowOnboarding(true);
        const version = await currentVersion();
        const seen = await querySQL("SELECT value FROM config WHERE key = 'last_seen_version'");
        const seenBefore: string | null = seen?.[0]?.value || null;
        setNews({ version, seenBefore });
        if (version && firstRun) {
          // Instalação nova: nada de "novidades", tudo é novo. Só registra a versão.
          await execSQL("INSERT OR REPLACE INTO config (key, value) VALUES ('last_seen_version', ?)", [version]);
        } else if (pendingReleases(CHANGELOG, seenBefore, version).length > 0) {
          setActiveTab('news');
        }
        const config = await querySQL("SELECT value FROM config WHERE key = 'accent_color'");
        applyAccent(config?.[0]?.value);
      } catch (e) {
        console.error('Erro ao carregar configurações iniciais:', e);
      }
      // Uma respiração curta: o carregamento não pisca na tela.
      const wait = Math.max(0, 900 - (Date.now() - startedAt));
      setTimeout(() => setIsDBReady(true), wait);
    }).catch(err => {
      console.error('DB Init Error:', err);
    });
  }, [isLoggedIn]);

  // Qualquer gravação feita fora da Agenda (Início, sessão, paciente) torna o cache dela velho.
  useEffect(() => {
    const onDataChanged = () => invalidateCalendarCache();
    window.addEventListener('data-changed', onDataChanged);
    return () => window.removeEventListener('data-changed', onDataChanged);
  }, []);

  useEffect(() => {
    const onConfig = async () => {
      try {
        const config = await querySQL("SELECT value FROM config WHERE key = 'accent_color'");
        applyAccent(config?.[0]?.value);
      } catch { /* banco ainda indisponível */ }
    };
    window.addEventListener('config-updated', onConfig);
    return () => window.removeEventListener('config-updated', onConfig);
  }, []);

  const go = useCallback((tab: string, nextIntent: string | null = null) => {
    setIntent(nextIntent);
    setActiveTab(tab);
    window.scrollTo({ top: 0 });
  }, []);

  const openPatient = useCallback((id: string) => {
    setSelectedPatientId(id);
    go('patient-detail');
  }, [go]);

  const openSession = useCallback((id: string, from?: string) => {
    setSelectedSessionId(id);
    setSessionBackTab(from || 'dashboard');
    go('session-detail');
  }, [go]);

  if (!isLoggedIn) {
    return <LoginPage onLogin={() => setIsLoggedIn(true)} />;
  }

  if (!isDBReady) {
    return <BreathingLoader />;
  }

  const clearIntent = () => setIntent(null);

  const renderContent = () => {
    switch (activeTab) {
      case 'patients':
        return <PatientsList onSelectPatient={openPatient} intent={intent} onIntentHandled={clearIntent} />;
      case 'patient-detail':
        return (
          <PatientDetail
            id={selectedPatientId}
            onBack={() => go('patients')}
            onOpenSession={id => openSession(id, 'patient-detail')}
          />
        );
      case 'calendar':
        return <CalendarView intent={intent} onIntentHandled={clearIntent} onOpenSession={id => openSession(id, 'calendar')} />;
      case 'reports':
        return <FinancialReport />;
      case 'settings':
        return <SettingsPage onNavigate={go} appVersion={news.version} />;
      case 'news':
        return <WhatsNewPage version={news.version} seenBefore={news.seenBefore} onNavigate={go} />;
      case 'session-detail':
        return (
          <SessionDetail
            id={selectedSessionId}
            onBack={() => go(sessionBackTab)}
            backLabel={{ dashboard: 'Início', calendar: 'Agenda', 'patient-detail': 'Paciente' }[sessionBackTab] || 'Voltar'}
            onOpenPatient={openPatient}
          />
        );
      case 'dashboard':
      default:
        return (
          <Dashboard
            onNavigate={go}
            onSelectPatient={openPatient}
            onSelectSession={id => openSession(id, 'dashboard')}
          />
        );
    }
  };

  const pageKey = `${activeTab}-${activeTab === 'patient-detail' ? selectedPatientId : ''}${activeTab === 'session-detail' ? selectedSessionId : ''}`;

  return (
    <div className="app">
      <Sidebar
        activeTab={NAV_OF[activeTab] || activeTab}
        onTabChange={tab => go(tab)}
        onOpenSession={id => openSession(id, 'dashboard')}
      />
      <div className="main">
        <TopBar onHome={() => go('dashboard')} onSelectPatient={openPatient} onNewSession={() => go('calendar', 'new-session')} />
        <main className="content">
          <div className="page" key={pageKey}>
            {renderContent()}
          </div>
        </main>
      </div>
      <UpdateNotice />
      {ErrorLogger && <Suspense fallback={null}><ErrorLogger /></Suspense>}
      {showOnboarding && <OnboardingModal onComplete={() => setShowOnboarding(false)} />}
    </div>
  );
};

export default App;
