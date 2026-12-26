import { execFileSync } from 'node:child_process';
import { PrismaPg } from '@prisma/adapter-pg';
import type { TestProject } from 'vitest/node';
import { cargarDatosIniciales } from '../../../src/carga-inicial/cargar-datos-iniciales.js';
import { PrismaClient } from '../../../src/generated/prisma/client.js';

declare module 'vitest' {
  export interface ProvidedContext {
    urlBaseDePruebas: string;
    urlBaseDePruebasApi: string;
  }
}

/** Para las reglas de PostgreSQL. Sus pruebas esperan el catálogo vacío. */
const BASE_DE_PRUEBAS = 'braille_pruebas';
/** Para la API completa. Tiene el catálogo cargado, porque las cuentas necesitan los roles. */
const BASE_DE_LA_API = 'braille_pruebas_api';
const SERVIDORES_LOCALES = ['localhost', '127.0.0.1', '[::1]'];

/**
 * Usa dos bases aparte de la de desarrollo, en el mismo servidor. Las crea si faltan y les aplica las
 * migraciones pendientes. No borra nada: las bases quedan para la próxima vez.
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

  proyecto.provide('urlBaseDePruebas', await prepararBase(url, BASE_DE_PRUEBAS));
  const urlDeLaApi = await prepararBase(url, BASE_DE_LA_API);
  await conBase(urlDeLaApi, cargarDatosIniciales);
  proyecto.provide('urlBaseDePruebasApi', urlDeLaApi);
}

async function prepararBase(servidor: URL, nombre: string): Promise<string> {
  await conBase(servidor.href, async (db) => {
    const existe = await db.$queryRaw<unknown[]>`
      SELECT 1 FROM pg_database WHERE datname = ${nombre}`;
    if (existe.length === 0) await db.$executeRawUnsafe(`CREATE DATABASE "${nombre}"`);
  });

  const url = new URL(servidor);
  url.pathname = `/${nombre}`;
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: url.href },
    stdio: 'pipe',
  });
  return url.href;
}

async function conBase(url: string, trabajo: (db: PrismaClient) => Promise<void>): Promise<void> {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    await trabajo(db);
  } finally {
    await db.$disconnect();
  }
}
