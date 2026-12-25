import { PrismaPg } from '@prisma/adapter-pg';
import { inject } from 'vitest';
import { PrismaClient, type Prisma } from '../../../src/generated/prisma/client.js';

export interface Sentencia {
  sql: string;
  valores: unknown[];
}

/** `rechaza` es la restricción (o el texto del error) que debe impedir la última sentencia. */
export interface Caso {
  nombre: string;
  rechaza?: string;
  antes?: Sentencia[];
  sentencia: Sentencia;
}

export function conectar(): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: inject('urlBaseDePruebas') }),
  });
}

export function sql(texto: string, ...valores: unknown[]): Sentencia {
  return { sql: texto, valores };
}

export function insertar(tabla: string, fila: Record<string, unknown>): Sentencia {
  const columnas = Object.keys(fila);
  const marcas = columnas.map((_, i) => `$${i + 1}`);
  return sql(
    `INSERT INTO "${tabla}" (${columnas.join(', ')}) VALUES (${marcas.join(', ')})`,
    ...Object.values(fila),
  );
}

export async function ejecutar(
  tx: Prisma.TransactionClient,
  sentencias: Sentencia[],
): Promise<void> {
  for (const s of sentencias) await tx.$executeRawUnsafe(s.sql, ...s.valores);
}

/** Mensaje original de PostgreSQL: trae la restricción o las columnas que fallaron. */
export function mensajeDeLaBase(error: unknown): string {
  const meta = (error as { meta?: unknown }).meta;
  return `${String(error)} ${JSON.stringify(meta ?? {})}`;
}

class Revertir extends Error {}

/** Corre `trabajo` en una transacción que siempre se revierte: ningún caso ve datos de otro. */
export async function sinGuardar(
  db: PrismaClient,
  trabajo: (tx: Prisma.TransactionClient) => Promise<void>,
): Promise<void> {
  await db
    .$transaction(
      async (tx) => {
        await trabajo(tx);
        throw new Revertir();
      },
      { timeout: 30_000 },
    )
    .catch((error: unknown) => {
      if (!(error instanceof Revertir)) throw error;
    });
}

/** Una prueba por caso, sobre los mismos datos de `base`. */
export function probarCasos(base: Sentencia[], casos: Caso[]): void {
  const db = conectar();
  afterAll(() => db.$disconnect());

  for (const { nombre, rechaza, antes = [], sentencia } of casos) {
    it(`${rechaza ? 'rechaza' : 'acepta'}: ${nombre}`, async () => {
      await sinGuardar(db, async (tx) => {
        await ejecutar(tx, [...base, ...antes]);
        const error = await ejecutar(tx, [sentencia]).then(
          () => undefined,
          (e: unknown) => mensajeDeLaBase(e),
        );
        if (rechaza) expect(error).toContain(rechaza);
        else expect(error).toBeUndefined();
      });
    });
  }
}
