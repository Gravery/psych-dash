// Testes do banco (migração e rotinas automáticas). Rodam no Node do Electron,
// porque o better-sqlite3 é compilado para ele: npm run test:db
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['electron/tests/**/*.test.mjs'],
    pool: 'forks',
  },
});
