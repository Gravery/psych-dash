import React, { useState } from 'react';
import { AppWindow, Globe, ArrowRight } from 'lucide-react';
import { execSQL } from '../../db/db';
import Logo from '../ui/Logo';
import { Dialog } from '../ui/Overlay';

interface OnboardingModalProps {
  onComplete: () => void;
}

const OnboardingModal: React.FC<OnboardingModalProps> = ({ onComplete }) => {
  const [mode, setMode] = useState<'desktop' | 'browser'>('desktop');
  const [step, setStep] = useState(1);

  const handleFinish = async () => {
    try {
      await execSQL("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)", ['execution_mode', mode]);
      await execSQL("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)", ['accent_color', 'musgo']);
      await execSQL("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)", ['notification_sound', 'bell']);

      if ((window as any).electronAPI) {
        (window as any).electronAPI.updateAppSettings({ executionMode: mode, startWithWindows: false });
      }

      onComplete();
    } catch (err) {
      console.error('Erro ao salvar onboarding:', err);
    }
  };

  const modeCard = (id: 'desktop' | 'browser', Icon: typeof Globe, title: string, text: string) => (
    <button type="button" className="mode-card" aria-pressed={mode === id} onClick={() => setMode(id)}>
      <Icon size={30} strokeWidth={1.7} />
      <b>{title}</b>
      <span>{text}</span>
    </button>
  );

  return (
    <Dialog labelledBy="onb-h" className="onboarding">
      {step === 1 ? (
        <>
          <div className="row between">
            <Logo size={48} />
            <div className="row gap-6" aria-label="Passo 1 de 2"><span className="step on" /><span className="step" /></div>
          </div>
          <div className="col gap-8">
            <p className="t-eyebrow">Boas-vindas ao psychdash</p>
            <h2 className="t-h1" id="onb-h">Como prefere abrir o consultório?</h2>
            <p className="t-muted">Dá para mudar depois em Ajustes › Sistema.</p>
          </div>
          <div className="mode-grid">
            {modeCard('desktop', AppWindow, 'Modo aplicativo', 'Interface independente, em janela própria. Recomendado.')}
            {modeCard('browser', Globe, 'Modo navegador', 'O sistema abre como uma aba no seu navegador.')}
          </div>
          <button type="button" className="btn-primary btn-block" onClick={() => setStep(2)}>
            Continuar <ArrowRight size={18} className="go" />
          </button>
        </>
      ) : (
        <div className="col gap-16" style={{ alignItems: 'center', textAlign: 'center', padding: '8px 0' }}>
          <Logo size={108} />
          <h2 className="t-h1 rise d3" id="onb-h">Tudo pronto!</h2>
          <p className="t-muted rise d4">Seu consultório foi plantado. Agora é só cadastrar pacientes e organizar a agenda.</p>
          <button type="button" className="btn-primary btn-block rise d5" onClick={handleFinish}>
            Começar a usar <ArrowRight size={18} className="go" />
          </button>
        </div>
      )}
    </Dialog>
  );
};

export default OnboardingModal;
