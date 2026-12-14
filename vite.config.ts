import { defineConfig } from 'vite';

// Relative Basis: funktioniert unter jedem GitHub-Pages-Unterpfad ohne Anpassung.
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  test: { include: ['tests/unit/**/*.test.ts'] },
});
