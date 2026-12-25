import { randomUUID } from 'node:crypto';
import type { Prisma } from '../../src/generated/prisma/client.js';
import { conectar, ejecutar, sql } from './soporte/casos.js';
import {
  autorizacion,
  habilitacion,
  metodologia,
  participacion,
  sesion,
  usuario,
} from './soporte/datos.js';

// RN-46: el inicio de una sesión de investigación autónoma, con dos conexiones a la vez. Estas
// pruebas sí guardan filas, porque una transacción solo ve lo que otra confirmó. Cada una crea
// personas nuevas, así que se pueden repetir sobre la misma base.
type Tx = Prisma.TransactionClient;

const HOY = `(now() AT TIME ZONE 'America/Bogota')::date`;
const TIEMPOS = { maxWait: 5_000, timeout: 10_000 };
const esperar = (ms: number) => new Promise<void>((resolver) => setTimeout(resolver, ms));

describe('Inicio de una sesión de investigación autónoma (RN-46)', () => {
  const db = conectar();
  afterAll(() => db.$disconnect());

  let estudiante: string;
  let metodo: string;

  beforeEach(async () => {
    estudiante = randomUUID();
    metodo = randomUUID();
    const administrador = randomUUID();
    await ejecutar(db, [
      usuario({ id: estudiante, edad_declarada: 30 }),
      usuario({ id: administrador }),
      metodologia({ id: metodo, nombre: `Series ${metodo}` }),
      participacion({ usuario_id: estudiante, registrado_por: administrador }),
      autorizacion({ usuario_id: estudiante }),
      autorizacion({ usuario_id: estudiante, tipo: 'consentimiento_investigacion' }),
      habilitacion({ estudiante_id: estudiante, habilitada_por: administrador }),
      sql(
        `UPDATE "HabilitacionInvestigacionAutonoma" SET fecha_jornada = ${HOY}
           WHERE estudiante_id = $1::uuid`,
        estudiante,
      ),
    ]);
  });

  /** Los pasos de RN-46. `pausa` corre con las filas ya bloqueadas. */
  function iniciar(pausa: () => Promise<void> = async () => {}): Promise<string> {
    const pasos = async (tx: Tx): Promise<string> => {
      const cuenta = await tx.$queryRawUnsafe<unknown[]>(
        `SELECT es_menor_edad FROM "Usuario" WHERE id = $1::uuid AND estado_cuenta = 'activa'
           AND NOT es_autoregistro AND NOT es_cuenta_prueba FOR SHARE`,
        estudiante,
      );
      if (cuenta.length === 0) throw new Error('cuenta no activa');
      const [habilitada] = await tx.$queryRawUnsafe<{ id: string }[]>(
        `SELECT id FROM "HabilitacionInvestigacionAutonoma" WHERE estudiante_id = $1::uuid
           AND estado = 'vigente' AND fecha_jornada = ${HOY} FOR UPDATE`,
        estudiante,
      );
      if (!habilitada) throw new Error('sin habilitación');
      const incluido = await tx.$queryRawUnsafe<unknown[]>(
        `SELECT usuario_id FROM "ParticipacionInvestigacion" WHERE usuario_id = $1::uuid
           AND incluido_muestra AND fecha_retiro_muestra IS NULL FOR SHARE`,
        estudiante,
      );
      if (incluido.length === 0) throw new Error('fuera de la muestra');
      const vigentes = await tx.$queryRawUnsafe<{ tipo: string }[]>(
        `SELECT tipo::text AS tipo FROM "RegistroAutorizacion" WHERE usuario_id = $1::uuid
           AND fecha_retiro IS NULL AND (vigente_hasta IS NULL OR vigente_hasta >= ${HOY})
           AND tipo IN ('datos_sensibles', 'consentimiento_investigacion') FOR SHARE`,
        estudiante,
      );
      if (vigentes.length !== 2) throw new Error('falta autorización');
      await pausa();
      const consumidas = await tx.$executeRawUnsafe(
        `UPDATE "HabilitacionInvestigacionAutonoma" SET estado = 'consumida', consumida_en = now()
           WHERE id = $1::uuid AND estado = 'vigente'`,
        habilitada.id,
      );
      if (consumidas !== 1) throw new Error('habilitación ya consumida');
      await ejecutar(tx, [
        sesion({
          codigo_sesion: randomUUID().slice(0, 12),
          estudiante_id: estudiante,
          tipo: 'autonoma',
          finalidad: 'investigacion',
          abierta_por: estudiante,
          habilitacion_autonoma_id: habilitada.id,
          metodologia_id: metodo,
          fecha_fin: null,
        }),
      ]);
      return 'inicia';
    };
    return db.$transaction(pasos, TIEMPOS).catch((error: unknown) => (error as Error).message);
  }

  /** Cierra la autorización de datos sensibles; `luego` corre antes de confirmar. */
  function cerrarAutorizacion(
    motivo: 'retiro' | 'reemplazo',
    luego: (tx: Tx) => Promise<void> = async () => {},
  ): Promise<void> {
    return db.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(
        `SELECT id FROM "Usuario" WHERE id = $1::uuid FOR UPDATE`,
        estudiante,
      );
      await tx.$executeRawUnsafe(
        `UPDATE "RegistroAutorizacion" SET fecha_retiro = now(), motivo_cierre = '${motivo}'
           WHERE usuario_id = $1::uuid AND tipo = 'datos_sensibles' AND fecha_retiro IS NULL`,
        estudiante,
      );
      await luego(tx);
    }, TIEMPOS);
  }

  const sesionesCreadas = () => db.sesionPractica.count({ where: { estudianteId: estudiante } });

  it('con dos inicios simultáneos, solo uno crea la sesión', async () => {
    const resultados = await Promise.all([
      iniciar(() => esperar(300)),
      iniciar(() => esperar(300)),
    ]);

    expect(resultados.sort()).toEqual(['inicia', 'sin habilitación']);
    expect(await sesionesCreadas()).toBe(1);
  });

  it('si el inicio llega primero, el retiro espera y la sesión se crea', async () => {
    let retirado = false;
    let retiro: Promise<void> | undefined;

    const resultado = await iniciar(async () => {
      retiro = cerrarAutorizacion('retiro').then(() => {
        retirado = true;
      });
      await esperar(300);
      expect(retirado).toBe(false);
    });
    await retiro;

    expect(resultado).toBe('inicia');
    expect(retirado).toBe(true);
  });

  it('si el retiro llega primero, el inicio espera, falla y conserva la habilitación', async () => {
    let respondio = false;
    let inicio: Promise<string> | undefined;

    await cerrarAutorizacion('retiro', async () => {
      inicio = iniciar().finally(() => {
        respondio = true;
      });
      await esperar(300);
      expect(respondio).toBe(false);
    });

    expect(await inicio).toBe('falta autorización');
    expect(await sesionesCreadas()).toBe(0);
    const habilitaciones = await db.habilitacionInvestigacionAutonoma.findMany({
      where: { estudianteId: estudiante },
    });
    expect(habilitaciones.map((h) => h.estado)).toEqual(['VIGENTE']);
  });

  it('si la autorización se renueva a la vez, el inicio ve la versión nueva', async () => {
    let inicio: Promise<string> | undefined;

    await cerrarAutorizacion('reemplazo', async (tx) => {
      await ejecutar(tx, [autorizacion({ usuario_id: estudiante, version_formato: 'v2' })]);
      inicio = iniciar();
      await esperar(300);
    });

    expect(await inicio).toBe('inicia');
  });
});
