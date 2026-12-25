import { execFileSync } from 'node:child_process';
import { PrismaPg } from '@prisma/adapter-pg';
import type { TestProject } from 'vitest/node';
import { PrismaClient } from '../../../src/generated/prisma/client.js';

declare module 'vitest' {
  export interface ProvidedContext {
    urlBaseDePruebas: string;
  }
}

const BASE_DE_PRUEBAS = 'braille_pruebas';
const SERVIDORES_LOCALES = ['localhost', '127.0.0.1', '[::1]'];

/**
 * Usa una base aparte de la de desarrollo, en el mismo servidor. La crea si falta y le aplica las
 * migraciones pendientes. No borra nada: los casos se revierten y la base queda para la próxima vez.
 */
export default async function preparar(proyecto: TestProject): Promise<void> {
  try {
    process.loadEnvFile();
  } catch {
    // sin archivo .env
  }
  if (!process.env.DATABASE_URL) throw new Error('Falta DATABASE_URL (ver .env.example).');
  const url = new URL(process.env.DATABASE_URL);
  if (!SERVIDORES_LOCALES.includes(url.hostname)) {
    throw new Error('Las pruebas de base de datos solo corren contra un PostgreSQL local.');
  }

  const servidor = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
  try {
    const existe = await servidor.$queryRaw<unknown[]>`
      SELECT 1 FROM pg_database WHERE datname = ${BASE_DE_PRUEBAS}`;
    if (existe.length === 0) {
      await servidor.$executeRawUnsafe(`CREATE DATABASE "${BASE_DE_PRUEBAS}"`);
    }
  } finally {
    await servidor.$disconnect();
  }

  url.pathname = `/${BASE_DE_PRUEBAS}`;
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: url.href },
    stdio: 'pipe',
  });
  proyecto.provide('urlBaseDePruebas', url.href);
}
