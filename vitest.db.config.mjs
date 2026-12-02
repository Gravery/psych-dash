// Testes do banco (migração e rotinas automáticas). Rodam no Node do Electron,
// porque o better-sqlite3 é compilado para ele: npm run test:db
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['electron/tests/**/*.test.mjs'],
    pool: 'forks',
    // Alguns testes criam vários bancos em disco. Na 1ª execução após o rebuild
    // (e com o antivírus do Windows varrendo os arquivos novos) passam dos 5 s padrão.
    testTimeout: 30_000,
  },
});
