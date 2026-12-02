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

As releases são geradas pelo GitHub Actions ([`.github/workflows/release.yml`](.github/workflows/release.yml)). Ao receber uma tag `v*`, o workflow roda num Windows, instala as dependências, roda os testes, compila o instalador (recompilando o `better-sqlite3` para o Electron) e publica o `.exe` numa GitHub Release com o nome da tag.

1. Atualize a versão no `package.json` (sem criar tag ainda) e faça commit na `main`:
```bash
npm version 1.2.0 --no-git-tag-version
git commit -am "versão 1.2.0"
git push
```
2. Crie a tag com o **mesmo número** e envie:
```bash
git tag v1.2.0
git push origin v1.2.0
```
3. Acompanhe na aba **Actions** do GitHub. Ao terminar, o instalador aparece em **Releases**, com notas geradas a partir dos commits.

Se a tag e a versão do `package.json` não baterem, o workflow falha logo no início com uma mensagem explicando o que corrigir. Nesse caso, apague a tag (`git push --delete origin v1.2.0` e `git tag -d v1.2.0`), corrija a versão e repita.

Para só conferir se o build passa, sem publicar nada, rode o workflow manualmente em **Actions → Release → Run workflow**: o instalador fica disponível como artefato da execução por 14 dias.

O instalador não é assinado digitalmente, então o Windows SmartScreen pode mostrar um aviso na primeira instalação ("Mais informações → Executar assim mesmo").

---
*Desenvolvido para proporcionar uma experiência fluida e segura no cotidiano clínico.*
