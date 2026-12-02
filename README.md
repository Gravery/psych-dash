# PsychDash - Dashboard para Psicólogos 🧠

**PsychDash** é uma aplicação desktop moderna, segura e offline, projetada especificamente para psicólogos gerenciarem seus consultórios com eficiência. Desenvolvida com foco em privacidade e facilidade de uso, a ferramenta centraliza a gestão de pacientes, atendimentos e financeiro.

## 🚀 Principais Funcionalidades

- **Gestão de Pacientes**: Cadastro completo com Anamnese, histórico de prontuários e anexos de documentos.
- **Agenda Inteligente**: Visualização mensal das sessões com suporte a agendamentos recorrentes (semanal, quinzenal, mensal).
- **Controle Visual de Status**:
    - **Clínico**: Azul (Agendada), Verde (Realizada), Vermelho (Falta/Cancelada).
    - **Financeiro**: Indicador visual discreto ($) para sessões pagas e pendentes.
- **Prontuário Digital**: Registro de evoluções clínicas por sessão ou anotações manuais.
- **Exportação de Documentos**: Geração automática de Prontuários em PDF e Recibos/Cobranças Mensais.
- **Customização**: Modo Escuro (Dark Mode) e Modo Claro (Light Mode) com detecção automática do sistema.
- **Segurança Offline**: Banco de dados local (SQLite) garantindo que as informações nunca saiam do seu computador.

## 🛠️ Tecnologias Utilizadas

- **Frontend**: React.ts + Vite
- **Desktop**: Electron
- **Estilização**: Vanilla CSS (Modern Design System)
- **Banco de Dados**: SQLite (better-sqlite3)
- **Ícones**: Lucide React
- **Documentação**: jsPDF & jsPDF-autotable

## 📂 Estrutura do Projeto

- `src/components/`: Componentes da interface divididos por módulos (Auth, Calendar, Dashboard, Patients).
- `src/db/`: Lógica de comunicação com o banco de dados.
- `electron/`: Código principal do Electron (Main process & Preload).
- `public/`: Ativos estáticos.

## 🏗️ Guia de Desenvolvimento

### Pré-requisitos
- Node.js (Versão 22 ou superior; o Vite 8 não roda no Node 18)
- npm

### Instalação
```bash
npm install --legacy-peer-deps
```
O `--legacy-peer-deps` é necessário porque o `vite-plugin-pwa` ainda não declara suporte ao Vite 8.

### Rodar em Desenvolvimento
```bash
npm run electron:dev
```

## 📦 Geração de Build (Executável)

Para gerar o instalador profissional do Windows (`.exe`):

1. Execute o comando de build:
```bash
npm run electron:build
```
2. O instalador será gerado na pasta `dist_electron/` com o nome `PsychDash Setup <versão>.exe`.

## 🚢 Publicar uma Release

As releases são geradas pelo GitHub Actions ([`.github/workflows/release.yml`](.github/workflows/release.yml)). Ao receber uma tag `v*`, o workflow roda num Windows, instala as dependências, roda os testes do front e os testes de migração do banco (`npm run test:db`; se algum falhar, nada é publicado), compila o instalador (recompilando o `better-sqlite3` para o Electron) e publica numa GitHub Release com o nome da tag o `.exe`, o `.blockmap` e o `latest.yml` (estes dois usados pela atualização automática).

A versão do app vem da tag: o workflow aplica o número da tag ao `package.json` antes do build, então não é preciso alterar a versão no repositório. A tag só precisa ser maior que a da última release, senão os apps instalados não oferecem a atualização.

1. Com a `main` atualizada, crie a tag e envie:
```bash
git tag v1.4.1
git push origin v1.4.1
```
2. Acompanhe na aba **Actions** do GitHub. Ao terminar, o instalador aparece em **Releases**, com notas geradas a partir dos commits.

Se algo falhar, apague a tag (`git push --delete origin v1.4.1` e `git tag -d v1.4.1`), corrija e repita.

Para só conferir se o build passa, sem publicar nada, rode o workflow manualmente em **Actions → Release → Run workflow**: o instalador fica disponível como artefato da execução por 14 dias.

O instalador não é assinado digitalmente, então o Windows SmartScreen pode mostrar um aviso na primeira instalação ("Mais informações → Executar assim mesmo").

---
*Desenvolvido para proporcionar uma experiência fluida e segura no cotidiano clínico.*
