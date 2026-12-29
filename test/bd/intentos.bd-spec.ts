import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { inject, vi } from 'vitest';
import { ROLES } from '../../src/carga-inicial/catalogo.js';
import type { SesionVigente } from '../../src/comun/acceso.js';
import type { NombreRol } from '../../src/comun/roles.js';
import type { Configuracion } from '../../src/config/configuracion.js';
import { ContenidosService } from '../../src/contenidos/contenidos.service.js';
import type { Prisma } from '../../src/generated/prisma/client.js';
import { GruposService } from '../../src/grupos/grupos.service.js';
import { IdentidadService } from '../../src/identidad/identidad.service.js';
import { SesionesService } from '../../src/identidad/sesiones.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { CodigosDeSesion } from '../../src/progreso/codigos-de-sesion.js';
import { esquemaIntento } from '../../src/progreso/intento.js';
import { IntentosService } from '../../src/progreso/intentos.service.js';
import { SesionesPracticaService } from '../../src/progreso/sesiones-practica.service.js';
import { crearApp } from '../soporte/crear-app.js';
import { baseEn, enCarrera } from './soporte/carrera.js';

// Los intentos, sobre `braille_pruebas_api`. Guarda filas: cada prueba crea sus personas. La forma de los
// datos se prueba en `test/intentos.e2e-spec.ts`.
const PRACTICAS = '/v1/sesiones-practica';
const NOMBRE = 'Persona Ficticia';
const SIN_PRACTICA = 'Esta práctica ya no está disponible. Vuelva a la lista de estudiantes.';
const NO_SE_GUARDO = 'No se pudo guardar una respuesta. Puede seguir practicando.';
const TERMINADA = [
  409,
  'Esta práctica ya terminó. Vuelva a la lista de estudiantes y abra una práctica nueva.',
  'PRACTICA_TERMINADA',
];
const HACE_MUCHO = new Date(0);
const MINUTO = 60_000;
type Tx = Prisma.TransactionClient;
type Datos = Record<string, unknown>;

describe('Intentos con PostgreSQL (RF-23, RF-29)', () => {
  let app: NestFastifyApplication;
  let db: PrismaService;
  let identidad: IdentidadService;
  let codigos: CodigosDeSesion;
  const registro: string[] = [];
  /** Identificador de cada módulo, por su código. */
  let modulos: Record<string, string>;
  let administrador: string;
  let tutor: string;
  let otroTutor: string;
  let estudiante: string;
  let deTutor: string;
  let deOtroTutor: string;

  beforeAll(async () => {
    db = new PrismaService({ urlBaseDeDatos: inject('urlBaseDePruebasApi') } as Configuracion);
    app = await crearApp({ base: db, registro });
    identidad = app.get(IdentidadService, { strict: false });
    codigos = app.get(CodigosDeSesion, { strict: false });
    const catalogo = await db.modulo.findMany({ where: { esPredefinido: true } });
    modulos = Object.fromEntries(catalogo.map(({ codigo, id }) => [codigo, id]));
  });
  afterAll(() => app?.close());
  beforeEach(async () => {
    registro.length = 0;
    vi.spyOn(codigos, 'generar');
    administrador = await guardarPersona(['ADMINISTRADOR']);
    tutor = await guardarPersona(['TUTOR']);
    otroTutor = await guardarPersona(['TUTOR']);
    estudiante = await guardarPersona(['ESTUDIANTE']);
    deTutor = await entrar(tutor);
    deOtroTutor = await entrar(otroTutor);
    await vincular();
    await darPorPresentadas('a', 'd', 'f', 'g');
  });
  afterEach(() => {
    const secretos = vi.mocked(codigos.generar).mock.results.map(({ value }) => String(value));
    vi.restoreAllMocks();
    // Caso 382.
    const respuestas = ['ACIERTO', 'ESCRITURA_SIGNO', 'mascaraRespuesta', 'mascara_respuesta'];
    for (const dato of [NOMBRE, ...secretos, ...respuestas])
      expect(registro.join('\n')).not.toContain(dato);
  });

  async function guardarPersona(
    roles: NombreRol[],
    cambios: Partial<Prisma.UsuarioCreateInput> = {},
  ): Promise<string> {
    const ahora = new Date();
    const { id } = await db.usuario.create({
      data: {
        nombreOSeudonimo: NOMBRE,
        esMenorEdad: false,
        estadoCuenta: 'ACTIVA',
        fechaRegistro: ahora,
        roles: {
          create: roles.map((rol) => ({
            rolId: ROLES.find((r) => r.nombre === rol.toLowerCase())!.id,
            fechaAsignacion: ahora,
          })),
        },
        preferencia: { create: { actualizadoEn: HACE_MUCHO } },
        ...cambios,
      },
    });
    return id;
  }
  const vincular = (estudianteId = estudiante, tutorId = tutor) =>
    db.vinculoTutorEstudiante.create({
      data: { tutorId, estudianteId, fechaAsignacion: HACE_MUCHO },
    });
  /** Letras del módulo 1 que el estudiante ya conoce: sin ellas no hay reconocimiento (caso 345). */
  async function darPorPresentadas(...letras: string[]) {
    const signos = await db.simboloBraille.findMany({ where: { caracter: { in: letras } } });
    await db.progresoSignoModulo.createMany({
      data: signos.map(({ id }) => ({
        usuarioId: estudiante,
        moduloId: modulos.M1!,
        simboloId: id,
        presentado: true,
        primeraPresentacionEn: HACE_MUCHO,
        actualizadoEn: HACE_MUCHO,
      })),
    });
  }
  const quitarVinculo = () =>
    db.vinculoTutorEstudiante.updateMany({
      where: { estudianteId: estudiante, tutorId: tutor },
      data: { activo: false },
    });
  const quitarRol = (usuarioId: string, rol: NombreRol) =>
    db.usuarioRol.deleteMany({ where: { usuarioId, rol: { nombre: rol.toLowerCase() } } });
  async function entrar(usuarioId: string): Promise<string> {
    const sesiones = app.get(SesionesService, { strict: false });
    return (await sesiones.abrir(db, { usuarioId, medio: 'CONTRASENA' }))!;
  }

  const pedir = (method: 'GET' | 'POST' | 'PATCH', url: string, token: string, payload?: object) =>
    app.inject({ method, url, payload, headers: { cookie: `__Host-sesion_acceso=${token}` } });
  const apertura = (cambios: Datos = {}) => ({
    id: randomUUID() as string,
    estudianteId: estudiante,
    modoNarracion: 'VOZ_SITIO' as const,
    ...cambios,
  });
  /** Abre una práctica y devuelve su identificador. */
  async function abierta(cambios: Datos = {}, token = deTutor): Promise<string> {
    const r = await pedir('POST', PRACTICAS, token, apertura(cambios));
    expect(r.statusCode).toBe(201);
    return r.json().id;
  }
  const cerrar = (id: string) => pedir('POST', `${PRACTICAS}/${id}/cierre`, deTutor);
  const ajustar = (id: string, tiempoCierreS: number) =>
    pedir('PATCH', `${PRACTICAS}/${id}`, deTutor, { tiempoCierreS });

  /** La d en formación, con los botones y en pizarra, en el minuto 1 de la práctica. */
  const escritura = (cambios: Datos = {}): Datos & { id: string } => ({
    id: randomUUID(),
    actividad: 'ESCRITURA_SIGNO',
    moduloId: modulos.M1,
    signoEsperado: 'd',
    mascaraEsperada: 25,
    mascaraRespuesta: 25,
    resultado: 'ACIERTO',
    origen: 'BOTONES',
    orientacion: 'PIZARRA',
    modo: 'FORMACION',
    tiempoCierreS: 3,
    desdeInicioMs: MINUTO,
    duracionMs: 1200,
    ...cambios,
  });
  const simultanea = (cambios: Datos = {}) => {
    const { tiempoCierreS: _, ...datos } = escritura();
    return { ...datos, modo: 'SIMULTANEO', orientacion: 'DIRECTA', ...cambios };
  };
  const punto = (cambios: Datos = {}) => {
    const { tiempoCierreS: _, modo: _modo, ...datos } = escritura();
    return {
      ...datos,
      actividad: 'DICTADO_PUNTO',
      moduloId: modulos.M0,
      signoEsperado: 'punto-3',
      mascaraEsperada: 4,
      mascaraRespuesta: 4,
      ...cambios,
    };
  };
  const reconocimiento = (cambios: Datos = {}): Datos & { id: string } => ({
    id: randomUUID(),
    actividad: 'RECONOCIMIENTO_SIGNO',
    moduloId: modulos.M1,
    signoEsperado: 'd',
    mascaraEsperada: 25,
    signoElegido: 'd',
    resultado: 'ACIERTO',
    desdeInicioMs: MINUTO,
    duracionMs: 1200,
    ...cambios,
  });
  const enviar = (practica: string, datos: object = escritura(), token = deTutor) =>
    pedir('POST', `${PRACTICAS}/${practica}/intentos`, token, datos);

  const guardada = (id: string) => db.sesionPractica.findUniqueOrThrow({ where: { id } });
  const intentosDe = (sesionId: string) =>
    db.intento.findMany({ where: { sesionId }, orderBy: { realizadoEn: 'asc' } });
  const problema = (r: { statusCode: number; json: () => object }) => {
    const { status, detail, motivo } = r.json() as Datos;
    expect(r.statusCode).toBe(status);
    return motivo === undefined ? [status, detail] : [status, detail, motivo];
  };

  /** Pone la práctica como si hubiera empezado hace tres horas. Los momentos son minutos desde ese inicio. */
  async function fijar(
    id: string,
    {
      ultima = 0,
      fin,
      estimado = false,
    }: { ultima?: number; fin?: number; estimado?: boolean } = {},
  ) {
    const fechaInicio = new Date(Date.now() - 180 * MINUTO);
    const en = (minuto: number) => new Date(fechaInicio.getTime() + minuto * MINUTO);
    await db.sesionPractica.update({
      where: { id },
      data: {
        fechaInicio,
        ultimaActividadEn: en(ultima),
        fechaFin: fin === undefined ? null : en(fin),
        finEstimado: estimado,
      },
    });
    return en;
  }
  const enMinuto = (minuto: number, cambios: Datos = {}) =>
    escritura({ desdeInicioMs: minuto * MINUTO, ...cambios });
  const estados = async (practica: string, minutos: number[]) => {
    const codigos: number[] = [];
    for (const minuto of minutos)
      codigos.push((await enviar(practica, enMinuto(minuto))).statusCode);
    return codigos;
  };

  describe('guardar', () => {
    it.each(['PIZARRA', 'DIRECTA'])(
      'casos 317, 323, 325 y 365: con botones en formación y %s, guarda todos los datos',
      async (orientacion) => {
        const practica = await abierta();
        const { fechaInicio, codigoSesion } = await guardada(practica);
        const signo = async (caracter: string) =>
          (await db.simboloBraille.findUniqueOrThrow({ where: { caracter } })).id;
        const datos = escritura({
          orientacion,
          mascaraRespuesta: 9,
          resultado: 'FALTANTE',
          tiempoCierreS: 9,
          desdeInicioMs: 4321,
        });
        const antes = Date.now();

        const r = await enviar(practica, datos);

        expect(r.statusCode).toBe(201);
        expect(r.json()).toEqual({ id: datos.id });
        const [fila, ...otras] = await intentosDe(practica);
        const { recibidoEn, ...resto } = fila!;
        expect(otras).toEqual([]);
        expect(resto).toEqual({
          id: datos.id,
          estudianteId: estudiante,
          sesionId: practica,
          moduloId: modulos.M1,
          tipoActividad: 'ESCRITURA_SIGNO',
          simboloEsperadoId: await signo('d'),
          mascaraEsperada: 25,
          simboloElegidoId: null,
          mascaraRespuesta: 9,
          resultado: 'FALTANTE',
          origenEntrada: 'BOTONES',
          orientacionEfectiva: orientacion,
          modoEscritura: 'FORMACION',
          tiempoCierreS: 9,
          tiempoDesdeInicioMs: 4321,
          duracionRespuestaMs: 1200,
          realizadoEn: new Date(fechaInicio.getTime() + 4321),
        });
        expect(recibidoEn.getTime()).toBeGreaterThanOrEqual(antes);
        expect(recibidoEn.getTime()).toBeLessThanOrEqual(Date.now());
        expect(r.body).not.toContain(codigoSesion);
      },
    );

    it('casos 318 y 319: con teclado o con botones, en formación o en simultáneo', async () => {
      const practica = await abierta();
      const formas = [
        escritura({ origen: 'TECLADO', orientacion: 'DIRECTA' }),
        simultanea({ origen: 'TECLADO' }),
        simultanea(),
      ];

      for (const datos of formas) expect((await enviar(practica, datos)).statusCode).toBe(201);

      const filas = new Map((await intentosDe(practica)).map((fila) => [fila.id, fila]));
      for (const { id, origen, modo } of formas as Datos[])
        expect(filas.get(id as string)).toMatchObject({
          origenEntrada: origen,
          modoEscritura: modo,
          orientacionEfectiva: 'DIRECTA',
          tiempoCierreS: modo === 'FORMACION' ? 3 : null,
        });
    });

    it.each(['IDENTIFICACION_PUNTO', 'DICTADO_PUNTO'])(
      'caso 320: %s, sin modo ni tiempo de cierre',
      async (actividad) => {
        const practica = await abierta();
        const conError = { mascaraRespuesta: 32, resultado: 'ERROR' };
        const deTeclado = { origen: 'TECLADO', orientacion: 'DIRECTA' };

        for (const datos of [punto({ actividad }), punto({ actividad, ...conError, ...deTeclado })])
          expect((await enviar(practica, datos)).statusCode).toBe(201);

        for (const fila of await intentosDe(practica))
          expect(fila).toMatchObject({
            tipoActividad: actividad,
            mascaraEsperada: 4,
            modoEscritura: null,
            tiempoCierreS: null,
            simboloElegidoId: null,
          });
      },
    );

    it('caso 321: un reconocimiento guarda la letra elegida y nada de la escritura', async () => {
      const practica = await abierta();
      const datos = reconocimiento({ signoElegido: 'f', resultado: 'ERROR' });

      expect((await enviar(practica, datos)).statusCode).toBe(201);

      const [fila] = await db.intento.findMany({
        where: { sesionId: practica },
        include: { simboloElegido: true },
      });
      expect(fila).toMatchObject({
        simboloElegido: { caracter: 'f' },
        resultado: 'ERROR',
        mascaraRespuesta: null,
        origenEntrada: null,
        orientacionEfectiva: null,
        modoEscritura: null,
        tiempoCierreS: null,
      });
    });

    it('caso 322: en una sesión de prueba, queda en la cuenta ficticia', async () => {
      const prueba = await guardarPersona(['ESTUDIANTE'], { esCuentaPrueba: true });
      const token = await entrar(administrador);
      const practica = await abierta({ finalidad: 'PRUEBA', estudianteId: prueba }, token);

      expect((await enviar(practica, escritura(), token)).statusCode).toBe(201);
      expect(await intentosDe(practica)).toMatchObject([{ estudianteId: prueba }]);
    });

    it('caso 324: cuenta como uso cuando ocurrió, y extiende la sesión de acceso', async () => {
      const practica = await abierta();
      const en = await fijar(practica, { ultima: 170 });
      const hace30 = new Date(Date.now() - 30 * MINUTO);
      const suAcceso = { where: { usuarioId: tutor } };
      await db.sesionAcceso.updateMany({
        ...suAcceso,
        data: { creadaEn: hace30, ultimaActividadEn: hace30 },
      });
      const antes = Date.now();

      expect((await enviar(practica, enMinuto(175))).statusCode).toBe(201);

      expect((await guardada(practica)).ultimaActividadEn).toEqual(en(175));
      const acceso = await db.sesionAcceso.findFirstOrThrow(suAcceso);
      expect(acceso.ultimaActividadEn.getTime()).toBeGreaterThanOrEqual(antes);
    });

    it('casos 327 y 328: el primero en formación llena el tiempo de cierre, y ninguno lo cambia', async () => {
      const practica = await abierta();
      const perfil = () =>
        db.preferenciaEstudiante.findUniqueOrThrow({ where: { usuarioId: estudiante } });
      const antes = await perfil();

      await enviar(practica, escritura({ tiempoCierreS: 9 }));
      expect((await guardada(practica)).tiempoCierreS).toBe(9);
      await enviar(practica, escritura({ tiempoCierreS: 5 }));
      expect((await guardada(practica)).tiempoCierreS).toBe(9);
      expect(await perfil()).toEqual(antes);

      await ajustar(practica, 12);
      await enviar(practica, escritura({ tiempoCierreS: 5 }));
      expect((await guardada(practica)).tiempoCierreS).toBe(12);
    });

    it('caso 329: sin formación, el tiempo de cierre sigue vacío', async () => {
      const practica = await abierta();

      for (const datos of [simultanea(), punto(), reconocimiento()])
        expect((await enviar(practica, datos)).statusCode).toBe(201);

      expect((await guardada(practica)).tiempoCierreS).toBeNull();
    });
  });

  describe('datos que no coinciden con el sistema', () => {
    const OTRO_MODULO = 'Este signo no es del módulo que se practica.';
    const OTRA_ACTIVIDAD = 'Este signo no corresponde a la actividad.';
    const OTROS_PUNTOS = 'Los puntos de este signo no coinciden con los del sistema.';
    const OTRO_RESULTADO = 'El resultado no coincide con la respuesta.';
    const NO_ES_UN_SIGNO = 'La opción que eligió no corresponde a un signo.';

    it.each<[string, () => object, string, string]>([
      [
        '340: el módulo no existe',
        () => escritura({ moduloId: randomUUID() }),
        'signoEsperado',
        OTRO_MODULO,
      ],
      [
        '340: el módulo enseña otros',
        () => escritura({ moduloId: modulos.M2 }),
        'signoEsperado',
        OTRO_MODULO,
      ],
      [
        '340: el signo no existe',
        () => escritura({ signoEsperado: '?' }),
        'signoEsperado',
        OTRO_MODULO,
      ],
      [
        '341: una letra dictada como punto',
        () => punto({ moduloId: modulos.M1, signoEsperado: 'd' }),
        'signoEsperado',
        OTRA_ACTIVIDAD,
      ],
      ...[escritura, reconocimiento].map((datos): [string, () => object, string, string] => [
        `341: un punto en ${datos.name}`,
        () => datos({ moduloId: modulos.M0, signoEsperado: 'punto-3' }),
        'signoEsperado',
        OTRA_ACTIVIDAD,
      ]),
      [
        '342: otros puntos esperados',
        () => escritura({ mascaraEsperada: 27, mascaraRespuesta: 27 }),
        'mascaraEsperada',
        OTROS_PUNTOS,
      ],
      [
        '342: también en el reconocimiento',
        () => reconocimiento({ mascaraEsperada: 27 }),
        'mascaraEsperada',
        OTROS_PUNTOS,
      ],
      ...(['ACIERTO', 'FALTANTE', 'SOBRANTE', 'MIXTO'] as const).map(
        (resultado): [string, () => object, string, string] => [
          `343: un espejo que dice ${resultado}`,
          () => escritura({ mascaraRespuesta: 11, resultado }),
          'resultado',
          OTRO_RESULTADO,
        ],
      ),
      ['343: un punto errado', () => punto({ mascaraRespuesta: 32 }), 'resultado', OTRO_RESULTADO],
      [
        '343: un reconocimiento errado',
        () => reconocimiento({ signoElegido: 'f' }),
        'resultado',
        OTRO_RESULTADO,
      ],
      [
        '343: un reconocimiento correcto',
        () => reconocimiento({ resultado: 'ERROR' }),
        'resultado',
        OTRO_RESULTADO,
      ],
      ...['?', 'punto-3'].map((signoElegido): [string, () => object, string, string] => [
        `344: se eligió ${signoElegido}`,
        () => reconocimiento({ signoElegido, resultado: 'ERROR' }),
        'signoElegido',
        NO_ES_UN_SIGNO,
      ]),
    ])('caso %s: 422 y no guarda nada', async (_caso, datos, campo, mensaje) => {
      const practica = await abierta();
      const antes = await guardada(practica);

      const r = await enviar(practica, datos());

      expect(problema(r)).toEqual([422, NO_SE_GUARDO]);
      expect(r.json().errores).toEqual([{ campo, mensaje }]);
      expect(await intentosDe(practica)).toEqual([]);
      expect(await guardada(practica)).toEqual(antes);
    });

    it('caso 353: un rechazo no afecta a los demás', async () => {
      const practica = await abierta();

      const respuestas = [
        await enviar(practica),
        await enviar(practica, escritura({ resultado: 'MIXTO' })),
        await enviar(practica),
      ];

      expect(respuestas.map((r) => r.statusCode)).toEqual([201, 422, 201]);
      expect(await intentosDe(practica)).toHaveLength(2);
    });
  });

  describe('reenvíos y desorden', () => {
    it('casos 346 y 354: el mismo intento otra vez, 200 y nada cambia', async () => {
      const practica = await abierta();
      for (const datos of [escritura(), simultanea(), punto(), reconocimiento()]) {
        expect((await enviar(practica, datos)).statusCode).toBe(201);
        const antes = [await intentosDe(practica), await guardada(practica)];

        const r = await enviar(practica, { ...datos, id: datos.id.toUpperCase() });

        expect(r.statusCode).toBe(200);
        expect(r.json()).toEqual({ id: datos.id });
        expect([await intentosDe(practica), await guardada(practica)]).toEqual(antes);
      }
    });

    it('caso 348: el mismo identificador con cualquier otro dato, 409 y queda el primero', async () => {
      const practica = await abierta();
      const datos = escritura();
      const elegida = reconocimiento({ signoElegido: 'f', resultado: 'ERROR' });
      for (const primero of [datos, elegida]) await enviar(practica, primero);
      const antes = await intentosDe(practica);

      const distintos: object[] = [
        ...[
          { moduloId: modulos.M2 },
          { signoEsperado: 'f' },
          { signoEsperado: '?' },
          { mascaraEsperada: 9 },
          { mascaraRespuesta: 9 },
          { resultado: 'FALTANTE' },
          { origen: 'TECLADO', orientacion: 'DIRECTA' },
          { orientacion: 'DIRECTA' },
          { tiempoCierreS: 4 },
          { desdeInicioMs: 1 },
          { duracionMs: 1 },
        ].map((cambio) => ({ ...datos, ...cambio })),
        simultanea({ id: datos.id }),
        reconocimiento({ id: datos.id }),
        { ...elegida, signoElegido: 'g' },
        { ...elegida, signoElegido: '?' },
      ];
      for (const distinto of distintos)
        expect(problema(await enviar(practica, distinto))).toEqual([409, NO_SE_GUARDO]);
      expect(await intentosDe(practica)).toEqual(antes);
    });

    it('caso 349: un identificador de otra práctica, propia o ajena, da el mismo 409', async () => {
      const primera = await abierta();
      const datos = escritura();
      await enviar(primera, datos);
      const segunda = await abierta();
      const otro = await guardarPersona(['ESTUDIANTE']);
      await vincular(otro, otroTutor);
      const ajena = await abierta({ estudianteId: otro }, deOtroTutor);

      const respuestas = [await enviar(segunda, datos), await enviar(ajena, datos, deOtroTutor)];

      for (const r of respuestas) expect(problema(r)).toEqual([409, NO_SE_GUARDO]);
      expect(await intentosDe(primera)).toHaveLength(1);
    });

    it('caso 350: un reenvío no se vuelve a juzgar', async () => {
      const practica = await abierta();
      const [deAntes, conOtroAlfabeto] = [enMinuto(5), enMinuto(6)];
      await fijar(practica, { ultima: 5 });
      for (const datos of [deAntes, conOtroAlfabeto]) await enviar(practica, datos);
      // Como si después se hubiera corregido la d en el catálogo.
      const viejos = { mascaraEsperada: 27, mascaraRespuesta: 27 };
      await db.intento.update({ where: { id: conOtroAlfabeto.id }, data: viejos });
      await fijar(practica, { ultima: 1, fin: 1 });

      const respuestas = [
        await enviar(practica, deAntes),
        await enviar(practica, { ...conOtroAlfabeto, ...viejos }),
      ];

      expect(respuestas.map((r) => r.statusCode)).toEqual([200, 200]);
    });

    it('casos 352 y 364: en otro orden quedan los dos, y la actividad no retrocede', async () => {
      const practica = await abierta();
      const en = await fijar(practica, { ultima: 10 });

      expect(await estados(practica, [40, 20])).toEqual([201, 201]);

      const filas = await intentosDe(practica);
      expect(filas.map(({ realizadoEn }) => realizadoEn)).toEqual([en(20), en(40)]);
      expect((await guardada(practica)).ultimaActividadEn).toEqual(en(40));
    });
  });

  describe('intentos que llegan tarde', () => {
    it('casos 355, 356 y 371: si la cerraron, el fin no se mueve y hay un minuto de margen', async () => {
      const practica = await abierta();
      const en = await fijar(practica, { ultima: 20, fin: 30 });

      expect(await estados(practica, [25, 30.5, 31])).toEqual([201, 201, 201]);
      const unPocoDespues = enMinuto(31, { desdeInicioMs: 31 * MINUTO + 1 });
      expect(problema(await enviar(practica, unPocoDespues))).toEqual(TERMINADA);

      expect(await guardada(practica)).toMatchObject({
        fechaFin: en(30),
        finEstimado: false,
        ultimaActividadEn: en(30),
      });
      expect(await intentosDe(practica)).toHaveLength(3);
    });

    it('caso 356: cerrada por la API, una respuesta de después recibe 409', async () => {
      const practica = await abierta();
      await cerrar(practica);

      const r = await enviar(practica, enMinuto(2));

      expect(problema(r)).toEqual(TERMINADA);
      expect(await intentosDe(practica)).toEqual([]);
    });

    it('casos 357 y 358: sin cierre, la práctica sigue mientras no pase una hora sin uso', async () => {
      const practica = await abierta();
      const en = await fijar(practica);
      expect((await pedir('GET', `${PRACTICAS}/${practica}`, deTutor)).json().terminada).toBe(true);

      expect(await estados(practica, [30, 80, 130, 175])).toEqual([201, 201, 201, 201]);

      expect(await guardada(practica)).toMatchObject({
        ultimaActividadEn: en(175),
        fechaFin: null,
        finEstimado: false,
      });
      const r = await pedir('GET', `${PRACTICAS}/${practica}`, deTutor);
      expect(r.json().terminada).toBe(false);
    });

    it('casos 359 y 367: si el cierre llegó antes que la cola, el fin estimado avanza', async () => {
      const practica = await abierta();
      const en = await fijar(practica, { ultima: 10 });
      await cerrar(practica);
      expect(await guardada(practica)).toMatchObject({ fechaFin: en(10), finEstimado: true });

      expect(await estados(practica, [40, 90, 60])).toEqual([201, 201, 201]);

      expect(await guardada(practica)).toMatchObject({
        fechaFin: en(90),
        finEstimado: true,
        ultimaActividadEn: en(90),
      });
      // El tiempo queda fijo en el fin.
      const r = await pedir('GET', `${PRACTICAS}/${practica}`, deTutor);
      expect(r.json()).toMatchObject({ terminada: true, transcurridoMs: 90 * MINUTO });
    });

    it('casos 360, 361 y 371: nunca pasa del inicio de la siguiente práctica', async () => {
      const practica = await abierta();
      const siguiente = await abierta();
      const en = await fijar(practica, { ultima: 10, fin: 10, estimado: true });
      await db.sesionPractica.update({
        where: { id: siguiente },
        data: { fechaInicio: en(50), ultimaActividadEn: en(50) },
      });
      const deLaSiguiente = await guardada(siguiente);

      expect(await estados(practica, [40])).toEqual([201]);
      expect(await guardada(practica)).toMatchObject({ fechaFin: en(40), finEstimado: true });
      // Por el margen entra, pero el fin se queda en el tope.
      expect(await estados(practica, [51])).toEqual([201]);
      const unPocoDespues = enMinuto(51, { desdeInicioMs: 51 * MINUTO + 1 });
      expect(problema(await enviar(practica, unPocoDespues))).toEqual(TERMINADA);

      expect(await guardada(practica)).toMatchObject({
        fechaFin: en(50),
        ultimaActividadEn: en(50),
      });
      expect(await guardada(siguiente)).toEqual(deLaSiguiente);
    });

    it('caso 360: la práctica de otro estudiante no pone un tope', async () => {
      const practica = await abierta();
      const otro = await guardarPersona(['ESTUDIANTE']);
      await vincular(otro);
      const deOtro = await abierta({ estudianteId: otro });
      const en = await fijar(practica, { ultima: 10 });
      await db.sesionPractica.update({
        where: { id: deOtro },
        data: { fechaInicio: en(20), ultimaActividadEn: en(20) },
      });

      expect(await estados(practica, [40])).toEqual([201]);
    });

    it.each([
      ['sin cerrar', undefined],
      ['con un fin estimado', 10],
    ])('caso 362: %s, con una hora sin uso ya terminó, y con menos no', async (_caso, fin) => {
      for (const [ms, estado] of [
        [70 * MINUTO, 409],
        [71 * MINUTO, 409],
        [70 * MINUTO - 1, 201],
      ] as const) {
        const practica = await abierta();
        await fijar(practica, { ultima: 10, fin, estimado: fin !== undefined });
        const antes = await guardada(practica);

        const r = await enviar(practica, escritura({ desdeInicioMs: ms }));

        expect(r.statusCode).toBe(estado);
        if (estado === 409) {
          expect(problema(r)).toEqual(TERMINADA);
          expect(await guardada(practica)).toEqual(antes);
        }
      }
    });

    it('caso 407: si el del minuto 70 llega antes que el del 40, se pierde', async () => {
      const practica = await abierta();
      const en = await fijar(practica);

      expect(await estados(practica, [70, 40])).toEqual([409, 201]);
      expect((await guardada(practica)).ultimaActividadEn).toEqual(en(40));
    });

    it('una práctica terminada va antes que los datos que no coinciden', async () => {
      const practica = await abierta();
      await fijar(practica, { ultima: 10, fin: 10 });

      expect(problema(await enviar(practica, enMinuto(20, { resultado: 'MIXTO' })))).toEqual(
        TERMINADA,
      );
    });
  });

  describe('la hora', () => {
    /** Los milisegundos desde el inicio hasta dentro de esos segundos. */
    const dentroDe = async (practica: string, segundos: number) =>
      Date.now() - (await guardada(practica)).fechaInicio.getTime() + segundos * 1000;

    it('casos 371 y 410: hasta un minuto en el futuro se guarda, sin adelantar la actividad', async () => {
      const practica = await abierta();
      const desdeInicioMs = await dentroDe(practica, 50);

      expect((await enviar(practica, escritura({ desdeInicioMs }))).statusCode).toBe(201);

      const { ultimaActividadEn, fechaInicio } = await guardada(practica);
      expect(ultimaActividadEn.getTime()).toBeLessThanOrEqual(Date.now());
      const [fila] = await intentosDe(practica);
      expect(fila!.realizadoEn).toEqual(new Date(fechaInicio.getTime() + desdeInicioMs));
    });

    it.each([
      ['poco más de un minuto', 70],
      ['más de una hora', 61 * 60],
    ])('caso 369: %s en el futuro, 422', async (_caso, segundos) => {
      const practica = await abierta();
      const antes = await guardada(practica);

      const desdeInicioMs = await dentroDe(practica, segundos);
      const r = await enviar(practica, escritura({ desdeInicioMs }));

      expect(problema(r)).toEqual([422, NO_SE_GUARDO]);
      expect(r.json().errores).toEqual([
        { campo: 'desdeInicioMs', mensaje: 'El tiempo de la respuesta no es válido.' },
      ]);
      expect(await guardada(practica)).toEqual(antes);
      expect(await intentosDe(practica)).toEqual([]);
    });

    it('casos 369 y 410: el margen es de un minuto exacto', async () => {
      const ahora = new Date();
      vi.useFakeTimers({ toFake: ['Date'], now: ahora });
      try {
        const practica = await abierta();

        const justo = await enviar(practica, escritura({ desdeInicioMs: MINUTO }));
        const unPocoMas = await enviar(practica, escritura({ desdeInicioMs: MINUTO + 1 }));

        expect([justo.statusCode, unPocoMas.statusCode]).toEqual([201, 422]);
        expect((await guardada(practica)).ultimaActividadEn).toEqual(ahora);
      } finally {
        vi.useRealTimers();
      }
    });

    it('caso 369: con un fin estimado reciente tampoco se guarda', async () => {
      const practica = await abierta();
      const en = await fijar(practica, { ultima: 179, fin: 179, estimado: true });

      const r = await enviar(practica, enMinuto(182));

      expect(r.statusCode).toBe(422);
      expect((await guardada(practica)).fechaFin).toEqual(en(179));
    });

    it('caso 370: la duración puede ser mayor que el tiempo de la sesión', async () => {
      const practica = await abierta();

      const r = await enviar(practica, escritura({ desdeInicioMs: 100, duracionMs: 90_000 }));

      expect(r.statusCode).toBe(201);
    });
  });

  describe('acceso', () => {
    it('caso 372: inexistente o de otra persona, el mismo 404', async () => {
      await vincular(estudiante, otroTutor);
      const practica = await abierta();

      for (const r of [
        await enviar(randomUUID()),
        await enviar(practica, escritura(), deOtroTutor),
      ])
        expect(problema(r)).toEqual([404, SIN_PRACTICA]);
      expect(await intentosDe(practica)).toEqual([]);
    });

    it('casos 373 y 376: si pierde al estudiante o suprimen la cuenta, 404 también al reenviar', async () => {
      const suprimir = () =>
        db.usuario.update({
          where: { id: estudiante },
          data: { estadoCuenta: 'ELIMINADA_O_ANONIMIZADA', nombreOSeudonimo: 'Cuenta suprimida' },
        });
      for (const perder of [quitarVinculo, suprimir]) {
        const practica = await abierta();
        const datos = escritura();
        await enviar(practica, datos);
        const antes = await guardada(practica);

        await perder();

        for (const intento of [datos, escritura()])
          expect(problema(await enviar(practica, intento))).toEqual([404, SIN_PRACTICA]);
        expect(await intentosDe(practica)).toHaveLength(1);
        expect(await guardada(practica)).toEqual(antes);
        await db.vinculoTutorEstudiante.updateMany({
          where: { estudianteId: estudiante },
          data: { activo: true },
        });
      }
    });

    it('caso 374: si sale del grupo pero sigue siendo suyo, la práctica sigue', async () => {
      const { id: metodologiaId } = await db.metodologia.findFirstOrThrow({
        where: { esPredeterminada: true },
      });
      const { id: grupoId } = await db.grupo.create({
        data: { nombre: 'Grupo A', tutorId: tutor, metodologiaId, fechaCreacion: new Date() },
      });
      await db.miembroGrupo.create({
        data: { grupoId, usuarioId: estudiante, fechaIngreso: HACE_MUCHO, activo: true },
      });
      const practica = await abierta();
      await db.miembroGrupo.updateMany({ where: { grupoId }, data: { activo: false } });

      expect((await enviar(practica)).statusCode).toBe(201);
    });

    it.each<[NombreRol, boolean]>([
      ['ADMINISTRADOR', true],
      ['TUTOR', false],
    ])('caso 375: quien pierde el rol de %s y conserva el otro, 404', async (rol, esPrueba) => {
      const persona = await guardarPersona(['TUTOR', 'ADMINISTRADOR']);
      const token = await entrar(persona);
      const estudianteId = await guardarPersona(['ESTUDIANTE'], { esCuentaPrueba: esPrueba });
      if (!esPrueba) await vincular(estudianteId, persona);
      const finalidad = esPrueba ? 'PRUEBA' : 'ORDINARIA';
      const practica = await abierta({ finalidad, estudianteId }, token);

      await quitarRol(persona, rol);

      expect(problema(await enviar(practica, escritura(), token))).toEqual([404, SIN_PRACTICA]);
    });

    it('casos 377 y 378: vencida la sesión de acceso, solo la misma persona envía la cola', async () => {
      const practica = await abierta();
      await db.sesionAcceso.updateMany({
        where: { usuarioId: tutor },
        data: { creadaEn: HACE_MUCHO, ultimaActividadEn: HACE_MUCHO, venceEn: new Date(1) },
      });
      const datos = escritura();

      const respuestas = [
        await enviar(practica, datos),
        await enviar(practica, datos, deOtroTutor),
        await enviar(practica, datos, await entrar(tutor)),
      ];

      expect(respuestas.map((r) => r.statusCode)).toEqual([401, 404, 201]);
    });
  });

  describe('carreras y fallos', () => {
    const practicasEn = (tx: Tx) => {
      const base = baseEn(tx);
      const grupos = new GruposService(base, identidad);
      const contenidos = new ContenidosService(base);
      return new SesionesPracticaService(base, identidad, contenidos, grupos, codigos);
    };
    const guardarEn =
      (practica: string, datos: object = escritura(), personaId = tutor) =>
      (tx: Tx) => {
        const base = baseEn(tx);
        return new IntentosService(base, practicasEn(tx), new ContenidosService(base)).guardar(
          practica,
          personaId,
          esquemaIntento.parse(datos),
        );
      };
    const cerrarEn = (id: string) => (tx: Tx) => practicasEn(tx).cerrar(id, tutor);
    const ajustarEn = (id: string) => (tx: Tx) =>
      practicasEn(tx).ajustar(id, tutor, { tiempoCierreS: 9 });
    const reemplazarEn = (tx: Tx) =>
      practicasEn(tx).abrir(apertura(), {
        usuario: { id: tutor, nombre: NOMBRE },
        roles: ['TUTOR'],
      } as unknown as SesionVigente);
    const retirarEn = (tx: Tx) =>
      new GruposService(baseEn(tx), identidad).terminarVinculo(estudiante, tutor, {
        usuario: { id: administrador, nombre: NOMBRE },
        roles: ['ADMINISTRADOR'],
      } as unknown as SesionVigente);

    it('caso 347: el mismo dos veces a la vez, queda uno', async () => {
      const practica = await abierta();
      const datos = escritura();

      const segundo = await enCarrera(db, guardarEn(practica, datos), guardarEn(practica, datos));

      expect(segundo).toEqual({ esNueva: false, id: datos.id });
      expect(await intentosDe(practica)).toHaveLength(1);
    });

    it('caso 351: dos distintos a la vez, quedan los dos', async () => {
      const practica = await abierta();
      const en = await fijar(practica);

      await enCarrera(
        db,
        guardarEn(practica, enMinuto(20, { tiempoCierreS: 9 })),
        guardarEn(practica, enMinuto(10)),
      );

      expect(await intentosDe(practica)).toHaveLength(2);
      expect(await guardada(practica)).toMatchObject({
        ultimaActividadEn: en(20),
        tiempoCierreS: 9,
      });
    });

    it('caso 408: el mismo identificador a la vez, en las prácticas de dos estudiantes', async () => {
      const otro = await guardarPersona(['ESTUDIANTE']);
      await vincular(otro, otroTutor);
      const [una, otra] = [await abierta(), await abierta({ estudianteId: otro }, deOtroTutor)];
      const datos = escritura();

      // Ninguna cuenta es la misma: decide la clave del intento.
      const segundo = enCarrera(db, guardarEn(una, datos), guardarEn(otra, datos, otroTutor));

      await expect(segundo).rejects.toMatchObject({ status: 409, message: NO_SE_GUARDO });
      expect(await intentosDe(una)).toHaveLength(1);
      expect(await intentosDe(otra)).toEqual([]);

      const nuevo = escritura();
      const respuestas = await Promise.all([enviar(una, nuevo), enviar(otra, nuevo, deOtroTutor)]);
      expect(respuestas.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    });

    it('caso 379: si pierde al estudiante primero, 404 y no se guarda', async () => {
      const practica = await abierta();

      const intento = enCarrera(db, retirarEn, guardarEn(practica));

      await expect(intento).rejects.toMatchObject({ status: 404 });
      expect(await intentosDe(practica)).toEqual([]);
    });

    it('caso 379: si el intento va primero, se guarda', async () => {
      const practica = await abierta();

      await enCarrera(db, guardarEn(practica), retirarEn);

      expect(await intentosDe(practica)).toHaveLength(1);
      expect((await enviar(practica)).statusCode).toBe(404);
    });

    it('caso 380: un intento que esperó al cierre se juzga con ese fin', async () => {
      for (const [minuto, estado] of [
        [170, 201],
        [185, 409],
      ] as const) {
        const practica = await abierta();
        await fijar(practica, { ultima: 175 });

        const intento = enCarrera(db, cerrarEn(practica), guardarEn(practica, enMinuto(minuto)));

        if (estado === 201) expect(await intento).toMatchObject({ esNueva: true });
        else await expect(intento).rejects.toMatchObject({ motivo: 'PRACTICA_TERMINADA' });
        expect(await guardada(practica)).toMatchObject({ finEstimado: false });
        expect(await intentosDe(practica)).toHaveLength(estado === 201 ? 1 : 0);
      }
    });

    it('caso 380: un cierre que esperó al intento lo conserva', async () => {
      const practica = await abierta();
      const en = await fijar(practica, { ultima: 170 });

      await enCarrera(db, guardarEn(practica, enMinuto(178)), cerrarEn(practica));

      const { fechaFin, ultimaActividadEn, finEstimado } = await guardada(practica);
      expect(ultimaActividadEn).toEqual(en(178));
      expect(fechaFin!.getTime()).toBeGreaterThan(en(178).getTime());
      expect(finEstimado).toBe(false);
    });

    it('caso 380: a la vez que un ajuste, vale el tiempo del tutor en los dos órdenes', async () => {
      for (const ajustePrimero of [true, false]) {
        const practica = await abierta();
        const operaciones = [ajustarEn(practica), guardarEn(practica)] as const;

        if (ajustePrimero) await enCarrera(db, operaciones[0], operaciones[1]);
        else await enCarrera(db, operaciones[1], operaciones[0]);

        expect((await guardada(practica)).tiempoCierreS).toBe(9);
        expect(await intentosDe(practica)).toMatchObject([{ tiempoCierreS: 3 }]);
      }
    });

    it('caso 409: si el intento va antes que el reemplazo, se guarda y después se cierra', async () => {
      const practica = await abierta();
      const en = await fijar(practica, { ultima: 100 });

      await enCarrera(db, guardarEn(practica, enMinuto(150)), reemplazarEn);

      expect(await intentosDe(practica)).toHaveLength(1);
      expect(await guardada(practica)).toMatchObject({ fechaFin: en(150), finEstimado: true });
    });

    it('caso 409: si va primero el reemplazo, decide cuándo respondió', async () => {
      for (const [minuto, entra] of [
        [150, true],
        [185, false],
      ] as const) {
        const practica = await abierta();
        const en = await fijar(practica, { ultima: 140 });

        const intento = enCarrera(db, reemplazarEn, guardarEn(practica, enMinuto(minuto)));

        if (entra) expect(await intento).toMatchObject({ esNueva: true });
        else await expect(intento).rejects.toMatchObject({ motivo: 'PRACTICA_TERMINADA' });
        expect(await intentosDe(practica)).toHaveLength(entra ? 1 : 0);
        expect(await guardada(practica)).toMatchObject({
          fechaFin: en(entra ? 150 : 140),
          finEstimado: true,
        });
      }
    });

    it('caso 380: por la API, todo a la vez y sin interbloqueos', async () => {
      const practica = await abierta();
      const repetido = escritura();

      const respuestas = await Promise.all([
        enviar(practica, repetido),
        enviar(practica, repetido),
        enviar(practica),
        ajustar(practica, 9),
        enviar(practica, simultanea()),
        cerrar(practica),
        enviar(practica),
        pedir('POST', PRACTICAS, deTutor, apertura()),
        enviar(practica, reconocimiento()),
      ]);

      // El minuto 1 cabe en el margen aunque la práctica se cierre enseguida.
      const intentos = [0, 1, 2, 4, 6, 8].map((i) => respuestas[i]!.statusCode);
      for (const codigo of intentos) expect([200, 201]).toContain(codigo);
      for (const { statusCode } of respuestas) expect(statusCode).toBeLessThan(500);
      expect(await intentosDe(practica)).toHaveLength(5);
    });

    it('caso 381: si falla el cambio de la sesión, tampoco queda el intento', async () => {
      const practica = await abierta();
      const datos = escritura();
      const antes = await guardada(practica);
      const real = db.$transaction.bind(db) as (
        trabajo: (tx: Tx) => Promise<unknown>,
        opciones?: object,
      ) => Promise<unknown>;
      const fallar = () =>
        Promise.reject(new Error(`Falla ficticia de ${NOMBRE}: ESCRITURA_SIGNO, ACIERTO`));
      const conFalla = (tx: Tx) =>
        new Proxy(tx, {
          get: (cliente, nombre) =>
            nombre === 'sesionPractica'
              ? new Proxy(cliente.sesionPractica, {
                  get: (tabla, operacion) =>
                    String(operacion).startsWith('update') ? fallar : Reflect.get(tabla, operacion),
                })
              : Reflect.get(cliente, nombre),
        });
      const guardarIntento = vi
        .spyOn(db, '$transaction')
        .mockImplementation(((trabajo: (tx: Tx) => Promise<unknown>, opciones?: object) =>
          real((tx) => trabajo(conFalla(tx)), opciones)) as never);

      const r = await enviar(practica, datos);

      expect(guardarIntento).toHaveBeenCalled();
      expect(r.statusCode).toBe(500);
      guardarIntento.mockRestore();
      expect(await intentosDe(practica)).toEqual([]);
      expect(await guardada(practica)).toEqual(antes);
      expect((await enviar(practica, datos)).statusCode).toBe(201);
    });
  });
});
