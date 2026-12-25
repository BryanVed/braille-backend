import { defineConfig } from 'vitest/config';

// Reglas que garantiza PostgreSQL. Necesita DATABASE_URL hacia un servidor local
// (docker compose up -d db). Usa la base `braille_pruebas`, no la de desarrollo.
export default defineConfig({
  test: {
    globals: true,
    root: './',
    include: ['test/bd/**/*.bd-spec.ts'],
    globalSetup: ['test/bd/soporte/preparar-bd.ts'],
    fileParallelism: false,
  },
});
