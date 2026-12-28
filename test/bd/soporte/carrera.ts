import type { Prisma, PrismaClient } from '../../../src/generated/prisma/client.js';
import type { PrismaService } from '../../../src/prisma/prisma.service.js';

type Tx = Prisma.TransactionClient;

/**
 * Corre `primera` y, sin confirmarla, lanza `segunda` en otra conexión. Confirma cuando PostgreSQL
 * informa que esa conexión espera a la primera. Si no llega a esperar, falla: el plazo lo ponen las
 * transacciones, que Prisma cancela a los 5 segundos. `mientras` corre en la primera, cuando la segunda ya
 * espera.
 */
export async function enCarrera<T>(
  db: PrismaClient,
  primera: (tx: Tx) => Promise<unknown>,
  segunda: (tx: Tx) => Promise<T>,
  mientras?: (tx: Tx) => Promise<unknown>,
): Promise<T> {
  let pendiente: Promise<T> | undefined;
  await db.$transaction(async (tx) => {
    await primera(tx);
    let conexion: number | undefined;
    let termino = false;
    pendiente = db.$transaction(async (otra) => {
      conexion = await pid(otra);
      return segunda(otra);
    });
    const marcar = () => (termino = true);
    pendiente.then(marcar, marcar);

    const bloquea = await pid(tx);
    while (!(await espera(db, conexion, bloquea)))
      if (termino) throw new Error('La segunda operación no esperó a la primera.');
    await mientras?.(tx);
  });
  return pendiente!;
}

/**
 * Una base para los servicios que abren su transacción: todo corre en la que controla `enCarrera`, que es
 * `ReadCommitted`. Falla si el servicio pide otro aislamiento: la prueba no demostraría lo que hace la API.
 */
export const baseEn = (tx: Tx): PrismaService =>
  new Proxy(tx, {
    get: (cliente, nombre) =>
      nombre === '$transaction'
        ? async (
            trabajo: (tx: Tx) => Promise<unknown>,
            { isolationLevel = 'ReadCommitted' }: { isolationLevel?: string } = {},
          ) => {
            if (isolationLevel !== 'ReadCommitted')
              throw new Error(
                `El servicio pidió ${isolationLevel} y la carrera usa ReadCommitted.`,
              );
            return trabajo(tx);
          }
        : Reflect.get(cliente, nombre),
  }) as PrismaService;

/**
 * Para un servicio que repite su transacción si el código ya es de otra cuenta. El primer intento corre en la
 * que controla `enCarrera`, y PostgreSQL la aborta. Los siguientes abren la suya, como en la API.
 */
export function soloLaPrimeraVezEn(db: PrismaService, tx: Tx): PrismaService {
  const base = baseEn(tx);
  let usada = false;
  return new Proxy(db, {
    get(real, nombre) {
      const de = nombre === '$transaction' && !usada ? base : real;
      if (nombre === '$transaction') usada = true;
      const valor: unknown = Reflect.get(de, nombre);
      return typeof valor === 'function' ? valor.bind(de) : valor;
    },
  });
}

async function pid(tx: Tx): Promise<number> {
  const [conexion] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
  return conexion!.pid;
}

/** Dice si la conexión `quien` espera un bloqueo de `aQuien`. */
async function espera(
  db: PrismaClient,
  quien: number | undefined,
  aQuien: number,
): Promise<boolean> {
  const [r] = await db.$queryRaw<{ si: boolean }[]>`
    SELECT coalesce(${aQuien}::int = ANY (pg_blocking_pids(${quien ?? 0}::int)), false) AS si`;
  return r!.si;
}
