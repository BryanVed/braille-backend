import { createHash, randomUUID } from 'node:crypto';
import { ROLES } from '../../src/carga-inicial/catalogo.js';
import type { Prisma, PrismaClient } from '../../src/generated/prisma/client.js';
import { SesionesService } from '../../src/identidad/sesiones.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { conectar, ejecutar, insertar, probarCasos, sinGuardar } from './soporte/casos.js';
import { ADMINISTRADOR, ESTUDIANTE, PERSONAS, TUTOR, id, usuario } from './soporte/datos.js';

// ADR-0021. El límite exacto ya cuenta como vencido.
type Tx = Prisma.TransactionClient;

/** Hora del día de prueba. `en('24:00:00')` es la medianoche siguiente. */
function en(hora: string): Date {
  const [h = 0, m = 0, s = 0] = hora.split(':').map(Number);
  return new Date(Date.UTC(2026, 0, 15) + ((h * 60 + m) * 60 + s) * 1000);
}
const huella = (token: string): string => createHash('sha256').update(token).digest('hex');
/** Versión física de la fila: cambia con cada escritura, aunque deje los mismos valores. */
async function version(tx: Tx, sesion: string): Promise<string | undefined> {
  const [fila] = await tx.$queryRaw<{ v: string }[]>`
    SELECT ctid::text AS v FROM "SesionAcceso" WHERE id = ${sesion}::uuid`;
  return fila?.v;
}
const crearServicio = (db: PrismaClient) => new SesionesService(db as PrismaService);

const sesionAcceso = (cambios: Record<string, unknown> = {}) =>
  insertar('SesionAcceso', {
    token_hash: huella('uno'),
    usuario_id: TUTOR,
    medio: 'contrasena',
    creada_en: '2026-01-15T10:00:00Z',
    ultima_actividad_en: '2026-01-15T10:00:00Z',
    vence_en: '2026-01-16T10:00:00Z',
    ...cambios,
  });

describe('Restricciones de SesionAcceso', () => {
  probarCasos(PERSONAS, [
    { nombre: 'última actividad en el momento de la entrada', sentencia: sesionAcceso() },
    {
      nombre: 'límite total igual a la entrada',
      rechaza: 'ck_sesion_acceso_fechas',
      sentencia: sesionAcceso({ vence_en: '2026-01-15T10:00:00Z' }),
    },
    {
      nombre: 'última actividad 1 ms antes de la entrada',
      rechaza: 'ck_sesion_acceso_fechas',
      sentencia: sesionAcceso({ ultima_actividad_en: '2026-01-15T09:59:59.999Z' }),
    },
    {
      nombre: 'huella repetida',
      rechaza: 'token_hash',
      antes: [sesionAcceso()],
      sentencia: sesionAcceso({ usuario_id: ADMINISTRADOR }),
    },
    {
      nombre: 'persona inexistente',
      rechaza: 'SesionAcceso_usuario_id_fkey',
      sentencia: sesionAcceso({ usuario_id: id(99) }),
    },
  ]);
});

describe('Sesiones de acceso', () => {
  const db = conectar();
  const sesiones = crearServicio(db);
  afterAll(() => db.$disconnect());

  /** Corre la prueba con los tres roles y las personas de prueba, y la revierte. */
  const conPersonas = (trabajo: (tx: Tx) => Promise<void>) => () =>
    sinGuardar(db, async (tx) => {
      await tx.rol.createMany({ data: ROLES });
      await ejecutar(tx, PERSONAS);
      await darRoles(tx, TUTOR, 'tutor');
      await trabajo(tx);
    });

  async function darRoles(tx: Tx, usuarioId: string, ...nombres: string[]): Promise<void> {
    const roles = ROLES.filter((r) => nombres.includes(r.nombre));
    await tx.usuarioRol.createMany({
      data: roles.map((r) => ({ usuarioId, rolId: r.id, fechaAsignacion: en('09:00:00') })),
    });
  }

  async function abrirDeTutor(tx: Tx, hora = '10:00:00'): Promise<string> {
    const token = await sesiones.abrir(tx, { usuarioId: TUTOR, medio: 'CONTRASENA' }, en(hora));
    if (!token) throw new Error('No se abrió la sesión.');
    return token;
  }

  const fila = (tx: Tx, token: string) =>
    tx.sesionAcceso.findUniqueOrThrow({ where: { tokenHash: huella(token) } });

  /** Cambia la última actividad sin pasar por el servicio. */
  const fijarActividad = (tx: Tx, token: string, hora: string) =>
    tx.sesionAcceso.update({
      where: { tokenHash: huella(token) },
      data: { ultimaActividadEn: en(hora) },
    });

  describe('abrir', () => {
    it(
      'entrega un token de 256 bits y guarda solo su huella',
      conPersonas(async (tx) => {
        const token = await abrirDeTutor(tx);

        expect(token).toMatch(/^[\w-]{43}$/);
        const guardada = await fila(tx, token);
        expect(guardada).toEqual({
          id: expect.any(String) as string,
          tokenHash: huella(token),
          usuarioId: TUTOR,
          medio: 'CONTRASENA',
          creadaEn: en('10:00:00'),
          ultimaActividadEn: en('10:00:00'),
          venceEn: en('34:00:00'),
        });
        expect(JSON.stringify(guardada)).not.toContain(token);
        expect(await abrirDeTutor(tx)).not.toBe(token);
      }),
    );

    it(
      'no crea la sesión si la credencial no permite ningún rol de la cuenta',
      conPersonas(async (tx) => {
        await darRoles(tx, ESTUDIANTE, 'estudiante');

        const abiertas = [
          await sesiones.abrir(tx, { usuarioId: ESTUDIANTE, medio: 'CONTRASENA' }),
          await sesiones.abrir(tx, { usuarioId: TUTOR, medio: 'CODIGO' }),
          await sesiones.abrir(tx, { usuarioId: ADMINISTRADOR, medio: 'CONTRASENA' }),
        ];

        expect(abiertas).toEqual([undefined, undefined, undefined]);
        expect(await tx.sesionAcceso.count({ where: { usuarioId: { in: PRUEBA } } })).toBe(0);
      }),
    );

    it.each([
      ['preregistro_menor', { es_menor_edad: true }],
      ['pendiente_aprobacion', {}],
      ['eliminada_o_anonimizada', { nombre_o_seudonimo: 'Cuenta suprimida' }],
    ])('no crea la sesión de una cuenta en estado %s', (estado, cambios) =>
      conPersonas(async (tx) => {
        const cuenta = id(50);
        await ejecutar(tx, [usuario({ id: cuenta, estado_cuenta: estado, ...cambios })]);
        await darRoles(tx, cuenta, 'estudiante', 'tutor', 'administrador');

        for (const medio of ['CODIGO', 'CONTRASENA'] as const)
          expect(await sesiones.abrir(tx, { usuarioId: cuenta, medio })).toBeUndefined();
        expect(await tx.sesionAcceso.count({ where: { usuarioId: cuenta } })).toBe(0);
      })(),
    );
  });

  describe('buscar', () => {
    it(
      'vence tras 1 hora sin actividad',
      conPersonas(async (tx) => {
        const token = await abrirDeTutor(tx);

        expect(await sesiones.buscar(token, en('10:59:59'), tx)).toEqual({
          id: (await fila(tx, token)).id,
          usuario: { id: TUTOR, nombre: 'Ana' },
          roles: ['TUTOR'],
          ultimaActividadEn: en('10:00:00'),
          venceEn: en('34:00:00'),
        });
        expect(await sesiones.buscar(token, en('11:00:00'), tx)).toBeUndefined();
      }),
    );

    it(
      'vence a las 24 horas de la entrada, aunque haya actividad reciente',
      conPersonas(async (tx) => {
        const token = await abrirDeTutor(tx);
        await fijarActividad(tx, token, '33:50:00');

        expect(await sesiones.buscar(token, en('33:59:59'), tx)).toBeDefined();
        expect(await sesiones.buscar(token, en('34:00:00'), tx)).toBeUndefined();
      }),
    );

    it(
      'entrega solo los roles que permite la credencial',
      conPersonas(async (tx) => {
        await darRoles(tx, ADMINISTRADOR, 'estudiante', 'tutor', 'administrador');
        const roles: unknown[] = [];
        for (const medio of ['CODIGO', 'CONTRASENA'] as const) {
          const token = await sesiones.abrir(
            tx,
            { usuarioId: ADMINISTRADOR, medio },
            en('10:00:00'),
          );
          roles.push((await sesiones.buscar(token ?? '', en('10:00:00'), tx))?.roles);
        }

        expect(roles).toEqual([['ESTUDIANTE'], ['TUTOR', 'ADMINISTRADOR']]);
      }),
    );

    it(
      'deja de servir si la cuenta pierde el rol o deja de estar activa',
      conPersonas(async (tx) => {
        const token = await abrirDeTutor(tx);
        await tx.usuarioRol.deleteMany({ where: { usuarioId: TUTOR } });
        expect(await sesiones.buscar(token, en('10:00:01'), tx)).toBeUndefined();

        await darRoles(tx, TUTOR, 'tutor');
        expect(await sesiones.buscar(token, en('10:00:01'), tx)).toBeDefined();
        await tx.usuario.update({
          where: { id: TUTOR },
          data: { estadoCuenta: 'PENDIENTE_APROBACION' },
        });
        expect(await sesiones.buscar(token, en('10:00:01'), tx)).toBeUndefined();
      }),
    );
  });

  describe('registrarActividad', () => {
    it(
      'escribe como máximo una vez por minuto',
      conPersonas(async (tx) => {
        const token = await abrirDeTutor(tx);
        const { id: sesion } = await fila(tx, token);
        const inicial = await version(tx, sesion);

        expect(await sesiones.registrarActividad(sesion, en('10:00:59'), tx)).toEqual(
          en('10:00:00'),
        );
        expect(await version(tx, sesion)).toBe(inicial);
        expect(await sesiones.registrarActividad(sesion, en('10:01:00'), tx)).toEqual(
          en('10:01:00'),
        );
        expect((await fila(tx, token)).ultimaActividadEn).toEqual(en('10:01:00'));
      }),
    );

    it(
      'no retrocede con una petición más antigua',
      conPersonas(async (tx) => {
        const token = await abrirDeTutor(tx);
        await fijarActividad(tx, token, '10:05:00');

        const { id: sesion } = await fila(tx, token);
        expect(await sesiones.registrarActividad(sesion, en('10:04:00'), tx)).toEqual(
          en('10:05:00'),
        );
        expect((await fila(tx, token)).ultimaActividadEn).toEqual(en('10:05:00'));
      }),
    );

    it.each([
      ['inactividad', '10:00:00', '11:00:00'],
      ['límite total', '33:50:00', '34:00:00'],
    ])('no revive una sesión vencida por %s', (_limite, actividad, ahora) =>
      conPersonas(async (tx) => {
        const token = await abrirDeTutor(tx);
        await fijarActividad(tx, token, actividad);
        const antes = await fila(tx, token);

        expect(await sesiones.registrarActividad(antes.id, en(ahora), tx)).toBeUndefined();
        expect(await fila(tx, token)).toEqual(antes);
      })(),
    );

    it(
      'se renueva sin un máximo de veces, pero no extiende el límite total',
      conPersonas(async (tx) => {
        const token = await abrirDeTutor(tx);
        const { id: sesion, venceEn } = await fila(tx, token);

        for (let minuto = 59; minuto < 24 * 60; minuto += 59) {
          const ahora = en(`10:${minuto}:00`);
          expect(await sesiones.registrarActividad(sesion, ahora, tx)).toEqual(ahora);
        }

        expect((await fila(tx, token)).venceEn).toEqual(venceEn);
        expect(await sesiones.registrarActividad(sesion, en('34:00:00'), tx)).toBeUndefined();
      }),
    );
  });

  it(
    'cerrar borra solo la sesión de ese navegador',
    conPersonas(async (tx) => {
      const [una, otra] = [await abrirDeTutor(tx), await abrirDeTutor(tx)];

      await sesiones.cerrar(una, tx);
      await sesiones.cerrar(una, tx);

      expect(await sesiones.buscar(una, en('10:00:01'), tx)).toBeUndefined();
      expect(await sesiones.buscar(otra, en('10:00:01'), tx)).toBeDefined();
    }),
  );

  it(
    'borrarVencidas quita las vencidas de todas las cuentas y deja las vigentes',
    conPersonas(async (tx) => {
      await darRoles(tx, ADMINISTRADOR, 'administrador');
      await abrirDeTutor(tx, '10:00:00');
      await sesiones.abrir(tx, { usuarioId: ADMINISTRADOR, medio: 'CONTRASENA' }, en('10:00:00'));
      const porLimiteTotal = await abrirDeTutor(tx, '-13:00:00');
      await fijarActividad(tx, porLimiteTotal, '10:59:00');
      const vigente = await abrirDeTutor(tx, '10:00:01');

      await sesiones.borrarVencidas(en('11:00:00'), tx);

      const quedan = await tx.sesionAcceso.findMany({ where: { usuarioId: { in: PRUEBA } } });
      expect(quedan.map((s) => s.tokenHash)).toEqual([huella(vigente)]);
    }),
  );
});

const PRUEBA = [ESTUDIANTE, TUTOR, ADMINISTRADOR];

// Dos conexiones a la vez. Estas pruebas sí guardan filas, porque una transacción solo ve lo que otra
// confirmó. Cada una crea una persona nueva. El orden lo fijan los bloqueos, no una espera.
describe('Sesiones de acceso simultáneas', () => {
  const db = conectar();
  const sesiones = crearServicio(db);
  afterAll(() => db.$disconnect());

  let persona: string;
  beforeEach(async () => {
    persona = randomUUID();
    await ejecutar(db, [usuario({ id: persona })]);
  });

  /** Sesión abierta a las 10:00:00. */
  async function guardarSesion(): Promise<{ id: string; token: string }> {
    const token = randomUUID();
    const { id: sesion } = await db.sesionAcceso.create({
      data: {
        tokenHash: huella(token),
        usuarioId: persona,
        medio: 'CONTRASENA',
        creadaEn: en('10:00:00'),
        ultimaActividadEn: en('10:00:00'),
        venceEn: en('34:00:00'),
      },
    });
    return { id: sesion, token };
  }

  const guardada = (sesion: string) => db.sesionAcceso.findUnique({ where: { id: sesion } });

  /**
   * Corre `primera` y, sin confirmarla, lanza `segunda` en otra conexión. Confirma cuando PostgreSQL
   * informa que esa conexión espera a la primera. Si no llega a esperar, falla: el plazo lo ponen las
   * transacciones, que Prisma cancela a los 5 segundos.
   */
  async function enCarrera<T>(
    primera: (tx: Tx) => Promise<unknown>,
    segunda: (tx: Tx) => Promise<T>,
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
      while (!(await espera(conexion, bloquea)))
        if (termino) throw new Error('La segunda operación no esperó a la primera.');
    });
    return pendiente!;
  }

  async function pid(tx: Tx): Promise<number> {
    const [conexion] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
    return conexion!.pid;
  }

  /** Dice si la conexión `quien` espera un bloqueo de `aQuien`. */
  async function espera(quien: number | undefined, aQuien: number): Promise<boolean> {
    const [r] = await db.$queryRaw<{ si: boolean }[]>`
      SELECT coalesce(${aQuien}::int = ANY (pg_blocking_pids(${quien ?? 0}::int)), false) AS si`;
    return r!.si;
  }

  it('la limpieza omite, sin esperar, la sesión que se está renovando', async () => {
    const { id: sesion } = await guardarSesion();

    await db.$transaction(async (tx) => {
      await sesiones.registrarActividad(sesion, en('10:59:59'), tx);
      await sesiones.borrarVencidas(en('11:00:01'));
    });

    expect((await guardada(sesion))?.ultimaActividadEn).toEqual(en('10:59:59'));
  });

  it('una renovación no revive la sesión que la limpieza ya borró', async () => {
    const { id: sesion } = await guardarSesion();

    const renovada = await enCarrera(
      (tx) => sesiones.borrarVencidas(en('11:00:00'), tx),
      (tx) => sesiones.registrarActividad(sesion, en('10:59:59'), tx),
    );

    expect(renovada).toBeUndefined();
    expect(await guardada(sesion)).toBeNull();
  });

  it('una petición en curso no revive la sesión que la persona cerró', async () => {
    const { id: sesion, token } = await guardarSesion();

    const renovada = await enCarrera(
      (tx) => sesiones.cerrar(token, tx),
      (tx) => sesiones.registrarActividad(sesion, en('10:30:00'), tx),
    );

    expect(renovada).toBeUndefined();
    expect(await guardada(sesion)).toBeNull();
  });

  it('de dos peticiones simultáneas, solo una escribe y las dos siguen', async () => {
    const { id: sesion } = await guardarSesion();
    let primera: Date | undefined;
    let escrita: string | undefined;

    const segunda = await enCarrera(
      async (tx) => {
        primera = await sesiones.registrarActividad(sesion, en('10:01:00'), tx);
        escrita = await version(tx, sesion);
      },
      (tx) => sesiones.registrarActividad(sesion, en('10:01:59'), tx),
    );

    expect([primera, segunda]).toEqual([en('10:01:00'), en('10:01:00')]);
    expect(await version(db, sesion)).toBe(escrita);
  });

  it('la limpieza deja la vencida bloqueada para la próxima vez', async () => {
    const [bloqueada, libre] = [await guardarSesion(), await guardarSesion()];

    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "SesionAcceso" WHERE id = ${bloqueada.id}::uuid FOR UPDATE`;
      await sesiones.borrarVencidas(en('11:00:00'));
      expect(await guardada(libre.id)).toBeNull();
      expect(await guardada(bloqueada.id)).not.toBeNull();
    });
    await sesiones.borrarVencidas(en('11:00:00'));

    expect(await guardada(bloqueada.id)).toBeNull();
  });
});
