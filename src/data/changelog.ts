// Novidades de cada versão, mostradas na aba "Novidades" depois de uma atualização.
// A versão precisa ser igual à da tag da release (v1.6.0 → '1.6.0'). Mais nova primeiro.
import type { LucideIcon } from 'lucide-react';
import { MessageCircle, PenLine, ShieldCheck, RotateCcw, CalendarDays, Type, RefreshCw, KeyRound, DatabaseZap, Receipt } from 'lucide-react';

export interface ChangeItem {
  icon: LucideIcon;
  title: string;
  text: string;
  /** Botão que leva até a novidade. */
  action?: { label: string; tab: string };
}

export interface Release {
  version: string;
  /** Mês da publicação, para exibir. */
  when: string;
  title: string;
  items: ChangeItem[];
}

export const CHANGELOG: Release[] = [
  {
    version: '1.6.0',
    when: 'dezembro de 2026',
    title: 'Confirmações pelo WhatsApp e cópia de segurança diária',
    items: [
      {
        icon: MessageCircle,
        title: 'Confirme as sessões pelo WhatsApp',
        text: 'O cartão Confirmações, no Início, mostra as sessões do próximo dia de atendimento. Um clique abre o WhatsApp com a mensagem pronta; quando o paciente responder, marque "Confirmou". Também dá para fazer isso direto na sessão, pela Agenda.',
        action: { label: 'Ver no Início', tab: 'dashboard' },
      },
      {
        icon: PenLine,
        title: 'A mensagem do seu jeito',
        text: 'Edite o texto em Ajustes. O nome do paciente, o dia e o horário entram sozinhos, e a prévia mostra como vai ficar.',
        action: { label: 'Editar mensagem', tab: 'settings' },
      },
      {
        icon: ShieldCheck,
        title: 'Uma cópia de segurança por dia, sem precisar lembrar',
        text: 'O Psychdash guarda uma cópia completa dos seus dados todos os dias. Escolha uma pasta do OneDrive, do Google Drive ou um pen drive para a cópia ficar fora do computador.',
        action: { label: 'Escolher a pasta', tab: 'settings' },
      },
      {
        icon: RotateCcw,
        title: 'Restaurar com um clique',
        text: 'As cópias recentes aparecem em Ajustes e podem ser restauradas com um clique. Antes de restaurar, os dados atuais são guardados, então dá para desfazer.',
      },
    ],
  },
  {
    version: '1.5.2',
    when: 'dezembro de 2026',
    title: 'Agenda mais espaçosa',
    items: [
      {
        icon: CalendarDays,
        title: 'O calendário ocupa a tela toda',
        text: 'Até 5 sessões por dia com nome e sobrenome; "+N mais" abre o restante no próprio dia. Os horários de hoje continuam no Início.',
        action: { label: 'Abrir a Agenda', tab: 'calendar' },
      },
      { icon: Type, title: 'Psychdash, com P maiúsculo', text: 'O nome aparece do mesmo jeito em todo o app.' },
    ],
  },
  {
    version: '1.5.0',
    when: 'dezembro de 2026',
    title: 'Mais segurança para os seus dados',
    items: [
      { icon: RefreshCw, title: 'Atualização automática', text: 'As novas versões chegam sozinhas; é só clicar em "Reiniciar agora" quando aparecer o aviso.' },
      { icon: KeyRound, title: 'Senha mais protegida', text: 'A senha de acesso passou a ser guardada com um método muito mais resistente a tentativas de descoberta.' },
      { icon: DatabaseZap, title: 'Atualizações sem risco para os dados', text: 'Antes de cada mudança na estrutura do banco, o app faz uma cópia completa. Se algo falhar, tudo volta como estava.' },
      { icon: Receipt, title: 'Acertos corrigidos', text: 'Lembretes avulsos e acertos atrasados não somem mais, e os valores do mês não contam pacientes mensais em dobro.' },
    ],
  },
];
