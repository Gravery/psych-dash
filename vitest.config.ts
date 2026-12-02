import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/tests/setup.ts'],
    // Os testes do banco rodam no Node do Electron: npm run test:db
    exclude: [...configDefaults.exclude, 'electron/**'],
  },
});
