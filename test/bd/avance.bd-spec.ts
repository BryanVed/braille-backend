import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { inject, vi } from 'vitest';
import { MODULOS, ROLES } from '../../src/carga-inicial/catalogo.js';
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
import { PresentacionesService } from '../../src/progreso/presentaciones.service.js';
import { SesionesPracticaService } from '../../src/progreso/sesiones-practica.service.js';
import { crearApp } from '../soporte/crear-app.js';
import { baseEn, enCarrera } from './soporte/carrera.js';

// Las presentaciones, el progreso y el avance, sobre `braille_pruebas_api`. Guarda filas: cada prueba crea sus
// personas. La forma de los datos se prueba en `test/presentaciones.e2e-spec.ts`.
const PRACTICAS = '/v1/sesiones-practica';
const NOMBRE = 'Persona Ficticia';
const SIN_PRACTICA = 'Esta práctica ya no está disponible. Vuelva a la lista de estudiantes.';
const NO_SE_GUARDO = 'No se pudo guardar una respuesta. Puede seguir practicando.';
const TERMINADA =
  'Esta práctica ya terminó. Vuelva a la lista de estudiantes y abra una práctica nueva.';
const SIN_PRESENTAR = 'Para reconocer signos, primero hay que presentarlos.';
const HACE_MUCHO = new Date(0);
const MINUTO = 60_000;
type Tx = Prisma.TransactionClient;
type Datos = Record<string, unknown>;

/** Los signos de cada módulo con sus puntos, en el orden en que se enseñan. */
const SIGNOS = Object.fromEntries(
  MODULOS.map(({ codigo, bloques }) => [
    codigo,
    bloques.flat().map(({ caracter, mascara }) => ({ caracter, mascara })),
  ]),
);
const MASCARAS = new Map(
  Object.values(SIGNOS).flatMap((signos) =>
    signos.map(({ caracter, mascara }) => [caracter, mascara] as const),
  ),
);
const deModulo = (codigo: string) => SIGNOS[codigo]!.map(({ caracter }) => caracter);

describe('Avance con PostgreSQL (RF-48, RF-44)', () => {
  let app: NestFastifyApplication;
  let db: PrismaService;
  let identidad: IdentidadService;
  /** Identificador de cada módulo, por su código. */
  let modulos: Record<string, string>;
  let tutor: string;
  let otroTutor: string;
  let estudiante: string;
  let deTutor: string;
  let deOtroTutor: string;
  const registro: string[] = [];

  beforeAll(async () => {
    db = new PrismaService({ urlBaseDeDatos: inject('urlBaseDePruebasApi') } as Configuracion);
    app = await crearApp({ base: db, registro });
    identidad = app.get(IdentidadService, { strict: false });
    const catalogo = await db.modulo.findMany({ where: { esPredefinido: true } });
    modulos = Object.fromEntries(catalogo.map(({ codigo, id }) => [codigo, id]));
  });
  afterAll(() => app?.close());
  beforeEach(async () => {
    registro.length = 0;
    tutor = await guardarPersona(['TUTOR']);
    otroTutor = await guardarPersona(['TUTOR']);
    estudiante = await guardarPersona(['ESTUDIANTE']);
    deTutor = await entrar(tutor);
    deOtroTutor = await entrar(otroTutor);
    await vincular();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    for (const dato of [NOMBRE, 'ESCRITURA_SIGNO', 'ACIERTO'])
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
  async function entrar(usuarioId: string): Promise<string> {
    const sesiones = app.get(SesionesService, { strict: false });
    return (await sesiones.abrir(db, { usuarioId, medio: 'CONTRASENA' }))!;
  }

  const pedir = (method: 'GET' | 'POST', url: string, token: string, payload?: object) =>
    app.inject({ method, url, payload, headers: { cookie: `__Host-sesion_acceso=${token}` } });
  const abrir = (cambios: Datos = {}, token = deTutor) =>
    pedir('POST', PRACTICAS, token, {
      id: randomUUID(),
      estudianteId: estudiante,
      modoNarracion: 'VOZ_SITIO',
      ...cambios,
    });
  /** Abre una práctica y devuelve su identificador. */
  async function abierta(cambios: Datos = {}, token = deTutor): Promise<string> {
    const r = await abrir(cambios, token);
    expect(r.statusCode).toBe(201);
    return r.json().id;
  }
  const ver = async (id: string, token = deTutor) =>
    (await pedir('GET', `${PRACTICAS}/${id}`, token)).json();
  const cerrar = (id: string) => pedir('POST', `${PRACTICAS}/${id}/cierre`, deTutor);

  /** La u del módulo 3, en el segundo 1 de la práctica. */
  const presentacion = (cambios: Datos = {}): Datos => ({
    moduloId: modulos.M3,
    signo: 'u',
    desdeInicioMs: 1000,
    ...cambios,
  });
  const presentar = (practica: string, cambios: Datos = {}, token = deTutor) =>
    pedir('POST', `${PRACTICAS}/${practica}/presentaciones`, token, presentacion(cambios));

  const comun = (signo: string, cambios: Datos): Datos => ({
    id: randomUUID(),
    signoEsperado: signo,
    mascaraEsperada: MASCARAS.get(signo),
    resultado: 'ACIERTO',
    desdeInicioMs: 1000,
    duracionMs: 1200,
    ...cambios,
  });
  /** Un acierto al escribir una letra del módulo 3 o, si es un punto, al marcarlo. */
  const acierto = (signo = 'u', cambios: Datos = {}): Datos => {
    const esPunto = signo.startsWith('punto-');
    return comun(signo, {
      actividad: esPunto ? 'DICTADO_PUNTO' : 'ESCRITURA_SIGNO',
      moduloId: esPunto ? modulos.M0 : modulos.M3,
      mascaraRespuesta: MASCARAS.get(signo),
      origen: 'BOTONES',
      orientacion: 'DIRECTA',
      ...(!esPunto && { modo: 'SIMULTANEO' }),
      ...cambios,
    });
  };
  const reconocimiento = (signo: string, elegido: string, cambios: Datos = {}): Datos =>
    comun(signo, {
      actividad: 'RECONOCIMIENTO_SIGNO',
      moduloId: modulos.M3,
      signoElegido: elegido,
      resultado: signo === elegido ? 'ACIERTO' : 'ERROR',
      ...cambios,
    });
  const enviar = (practica: string, datos: Datos = acierto(), token = deTutor) =>
    pedir('POST', `${PRACTICAS}/${practica}/intentos`, token, datos);
  const enMinuto = (minuto: number) => ({ desdeInicioMs: minuto * MINUTO });

  async function presentarTodos(practica: string, signos: string[], cambios: Datos = {}) {
    for (const signo of signos)
      expect((await presentar(practica, { signo, ...cambios })).statusCode).toBe(204);
  }
  async function acertarTodos(practica: string, signos: string[], cambios: Datos = {}) {
    for (const signo of signos)
      expect((await enviar(practica, acierto(signo, cambios))).statusCode).toBe(201);
  }

  const guardada = (id: string) => db.sesionPractica.findUniqueOrThrow({ where: { id } });
  const intentos = (estudianteId = estudiante) => db.intento.count({ where: { estudianteId } });
  const fase = (nombre: 'LECTURA' | 'ESCRITURA', modulo = 'M3', usuarioId = estudiante) =>
    db.progresoModulo.findUnique({
      where: {
        usuarioId_moduloId_fase: { usuarioId, moduloId: modulos[modulo]!, fase: nombre },
      },
    });
  const progreso = async (caracter = 'u', usuarioId = estudiante) => {
    const { id: simboloId } = await db.simboloBraille.findUniqueOrThrow({ where: { caracter } });
    return db.progresoSignoModulo.findFirst({ where: { usuarioId, simboloId } });
  };
  /** Todo lo guardado del avance, para comprobar que no cambió. */
  const todo = async (usuarioId = estudiante) => [
    await db.progresoModulo.findMany({
      where: { usuarioId },
      orderBy: [{ moduloId: 'asc' }, { fase: 'asc' }],
    }),
    await db.progresoSignoModulo.findMany({ where: { usuarioId }, orderBy: { simboloId: 'asc' } }),
  ];
  const problema = (r: { statusCode: number; json: () => object }) => {
    const { status, detail, motivo, errores } = r.json() as Datos;
    expect(r.statusCode).toBe(status);
    return [status, detail, motivo ?? errores];
  };

  /** Pone la práctica como si hubiera empezado hace tres horas, con uso hasta ese minuto. */
  async function fijar(id: string, ultima = 100) {
    const fechaInicio = new Date(Date.now() - 180 * MINUTO);
    const en = (minuto: number) => new Date(fechaInicio.getTime() + minuto * MINUTO);
    await db.sesionPractica.update({
      where: { id },
      data: { fechaInicio, ultimaActividadEn: en(ultima) },
    });
    return en;
  }

  describe('presentaciones', () => {
    it.each([
      ['una letra', 'M3', 'u'],
      ['un punto del módulo 0', 'M0', 'punto-3'],
    ])('caso 384: %s queda presentada, sin crear un intento', async (_caso, modulo, signo) => {
      const practica = await abierta();
      const en = await fijar(practica, 150);

      const r = await presentar(practica, { moduloId: modulos[modulo], signo, ...enMinuto(160) });

      expect([r.statusCode, r.body]).toEqual([204, '']);
      expect(await progreso(signo)).toMatchObject({
        moduloId: modulos[modulo],
        presentado: true,
        primeraPresentacionEn: en(160),
        acertadoEscritura: false,
        pendienteRepaso: false,
      });
      expect(await fase('LECTURA', modulo)).toMatchObject({
        estado: 'EN_CURSO',
        fechaInicio: en(160),
        fechaAprobacion: null,
        sesionAprobacionId: null,
      });
      expect(await fase('ESCRITURA', modulo)).toBeNull();
      expect(await intentos()).toBe(0);
    });

    it('caso 384: cuenta como uso cuando ocurrió, también otra vez, pero no al reenviarla', async () => {
      const practica = await abierta();
      const en = await fijar(practica);
      const suAcceso = { where: { usuarioId: tutor } };
      const hace30 = new Date(Date.now() - 30 * MINUTO);
      await db.sesionAcceso.updateMany({
        ...suAcceso,
        data: { creadaEn: hace30, ultimaActividadEn: hace30 },
      });
      const antes = Date.now();

      await presentar(practica, enMinuto(150));
      expect((await guardada(practica)).ultimaActividadEn).toEqual(en(150));
      const acceso = await db.sesionAcceso.findFirstOrThrow(suAcceso);
      expect(acceso.ultimaActividadEn.getTime()).toBeGreaterThanOrEqual(antes);

      const avance = await todo();
      await presentar(practica, enMinuto(170));
      expect((await guardada(practica)).ultimaActividadEn).toEqual(en(170));
      const fila = await guardada(practica);
      for (const minuto of [150, 170])
        expect((await presentar(practica, enMinuto(minuto))).statusCode).toBe(204);
      expect(await guardada(practica)).toEqual(fila);
      expect(await todo()).toEqual(avance);
    });

    it('caso 384: con el reloj del sitio adelantado, reenviarla tampoco cuenta como uso', async () => {
      const practica = await abierta();
      await fijar(practica, 179);
      // Medio minuto en el futuro: cabe en el margen, y el uso queda en la hora del servidor.
      const aviso = { desdeInicioMs: 180 * MINUTO + 30_000 };
      expect((await presentar(practica, aviso)).statusCode).toBe(204);
      const fila = await guardada(practica);

      expect((await presentar(practica, aviso)).statusCode).toBe(204);

      expect(await guardada(practica)).toEqual(fila);
    });

    it('caso 385: otra vez otro día no cambia el avance, y si llega una más antigua queda esa', async () => {
      const primera = await abierta();
      const en = await fijar(primera);
      await presentar(primera, enMinuto(120));
      const antes = await todo();
      const segunda = await abierta();

      expect((await presentar(segunda)).statusCode).toBe(204);
      expect(await todo()).toEqual(antes);

      expect((await presentar(primera, enMinuto(110))).statusCode).toBe(204);
      expect((await progreso())!.primeraPresentacionEn).toEqual(en(110));
    });

    it.each<[string, () => Datos, unknown[]]>([
      [
        'el signo es de otro módulo',
        () => ({ signo: 'a' }),
        [
          422,
          NO_SE_GUARDO,
          [{ campo: 'signo', mensaje: 'Este signo no es del módulo que se practica.' }],
        ],
      ],
      [
        'el signo no existe',
        () => ({ signo: '?' }),
        [
          422,
          NO_SE_GUARDO,
          [{ campo: 'signo', mensaje: 'Este signo no es del módulo que se practica.' }],
        ],
      ],
      [
        'el módulo no existe',
        () => ({ moduloId: randomUUID() }),
        [
          422,
          NO_SE_GUARDO,
          [{ campo: 'signo', mensaje: 'Este signo no es del módulo que se practica.' }],
        ],
      ],
      [
        'el tiempo está en el futuro',
        () => enMinuto(5),
        [
          422,
          NO_SE_GUARDO,
          [{ campo: 'desdeInicioMs', mensaje: 'El tiempo de la respuesta no es válido.' }],
        ],
      ],
    ])('caso 386: si %s, 422 y no cambia nada', async (_caso, cambios, respuesta) => {
      const practica = await abierta();
      const antes = await guardada(practica);

      expect(problema(await presentar(practica, cambios()))).toEqual(respuesta);

      expect(await todo()).toEqual([[], []]);
      expect(await guardada(practica)).toEqual(antes);
    });

    it('caso 386: después del fin, 409; si ocurrió antes, vale', async () => {
      const practica = await abierta();
      await fijar(practica, 175);
      await cerrar(practica);
      const antes = await guardada(practica);

      const tarde = await presentar(practica, enMinuto(182));
      expect(problema(tarde)).toEqual([409, TERMINADA, 'PRACTICA_TERMINADA']);
      expect(await todo()).toEqual([[], []]);

      expect((await presentar(practica, enMinuto(170))).statusCode).toBe(204);
      expect(await guardada(practica)).toEqual(antes);
    });

    it('caso 386: si la abrió otra persona o ya no existe, el mismo 404', async () => {
      const practica = await abierta();
      await vincular(estudiante, otroTutor);

      const ajena = await presentar(practica, {}, deOtroTutor);
      const inexistente = await presentar(randomUUID());

      for (const r of [ajena, inexistente])
        expect(problema(r)).toEqual([404, SIN_PRACTICA, undefined]);
      expect(await todo()).toEqual([[], []]);
    });

    it.each(['M0', 'M3'])(
      'casos 387, 393 y 397: al presentar todos los de %s, la lectura queda completa una sola vez',
      async (modulo) => {
        const signos = deModulo(modulo);
        const deEse = { moduloId: modulos[modulo] };
        const primera = await abierta();
        const en = await fijar(primera);
        // La más reciente llega de primera: la fecha es la suya.
        await presentarTodos(primera, signos.slice(0, 1), { ...deEse, ...enMinuto(140) });
        await presentarTodos(primera, signos.slice(1, -1), { ...deEse, ...enMinuto(110) });
        expect(await fase('LECTURA', modulo)).toMatchObject({ estado: 'EN_CURSO' });
        const segunda = await abierta();

        await presentarTodos(primera, signos.slice(-1), { ...deEse, ...enMinuto(120) });

        const completa = await fase('LECTURA', modulo);
        expect(completa).toMatchObject({
          estado: 'APROBADO',
          fechaInicio: en(110),
          fechaAprobacion: en(140),
          sesionAprobacionId: primera,
        });
        // Una más antigua o de otra práctica no la cambia.
        await presentarTodos(primera, signos.slice(0, 1), { ...deEse, ...enMinuto(101) });
        await presentarTodos(segunda, signos, deEse);
        expect(await fase('LECTURA', modulo)).toEqual(completa);
      },
    );

    it('caso 393: la sesión de la lectura es la del aviso que la completó', async () => {
      const signos = deModulo('M3');
      const primera = await abierta();
      const en = await fijar(primera);
      const segunda = await abierta();
      await presentarTodos(segunda, signos.slice(1));

      await presentarTodos(primera, signos.slice(0, 1), enMinuto(120));

      const { fechaInicio } = await guardada(segunda);
      expect(await fase('LECTURA')).toMatchObject({
        fechaInicio: en(120),
        fechaAprobacion: new Date(fechaInicio.getTime() + 1000),
        sesionAprobacionId: primera,
      });
    });
  });

  describe('reconocimiento', () => {
    it('caso 345: con cuatro signos presentados, se guarda', async () => {
      const practica = await abierta();
      await presentarTodos(practica, ['u', 'v', 'x', 'y']);

      const r = await enviar(practica, reconocimiento('u', 'v'));

      expect(r.statusCode).toBe(201);
    });

    it.each([
      ['faltan signos presentados', ['u', 'v', 'x'], 'u', 'v', 'signoEsperado'],
      ['el esperado no se ha presentado', ['v', 'x', 'y', 'z'], 'u', 'v', 'signoEsperado'],
      ['el elegido no se ha presentado', ['u', 'v', 'x', 'y'], 'u', 'z', 'signoElegido'],
    ])('caso 345: si %s, 422 y no guarda nada', async (_caso, vistos, signo, elegido, campo) => {
      const practica = await abierta();
      await presentarTodos(practica, vistos);
      const antes = [await guardada(practica), await todo()];

      const r = await enviar(practica, reconocimiento(signo, elegido));

      expect(problema(r)).toEqual([422, NO_SE_GUARDO, [{ campo, mensaje: SIN_PRESENTAR }]]);
      expect(await intentos()).toBe(0);
      expect([await guardada(practica), await todo()]).toEqual(antes);
    });

    it('caso 345: valen los de un módulo aprobado, no los de otro sin aprobar ni los puntos', async () => {
      const practica = await abierta();
      const [m0, m2] = [{ moduloId: modulos.M0 }, { moduloId: modulos.M2 }];
      await presentarTodos(practica, deModulo('M0'), m0);
      await acertarTodos(practica, deModulo('M0'));
      expect(await fase('ESCRITURA', 'M0')).toMatchObject({ estado: 'APROBADO' });
      await presentarTodos(practica, ['k'], m2);
      await presentarTodos(practica, deModulo('M3'));
      const conLaU = () => enviar(practica, reconocimiento('k', 'u', m2));

      expect((await conLaU()).statusCode).toBe(422);

      await acertarTodos(practica, deModulo('M3'));
      expect((await conLaU()).statusCode).toBe(201);
    });
  });

  describe('progreso', () => {
    it.each([
      ['una letra', 'M3', 'u'],
      ['un punto dictado', 'M0', 'punto-3'],
    ])('caso 388: el primer acierto de %s empieza la escritura', async (_caso, modulo, signo) => {
      const practica = await abierta();
      const en = await fijar(practica);

      expect((await enviar(practica, acierto(signo, enMinuto(120)))).statusCode).toBe(201);

      expect(await progreso(signo)).toMatchObject({
        presentado: false,
        primeraPresentacionEn: null,
        acertadoEscritura: true,
      });
      expect(await fase('ESCRITURA', modulo)).toMatchObject({
        estado: 'EN_CURSO',
        fechaInicio: en(120),
        fechaAprobacion: null,
        sesionAprobacionId: null,
      });
      expect(await fase('LECTURA', modulo)).toBeNull();
    });

    it('casos 389 y 390: un error, un reconocimiento o una identificación no cambian el avance', async () => {
      const practica = await abierta();
      await presentarTodos(practica, ['u', 'v', 'x', 'y']);
      const deIdentificar = { actividad: 'IDENTIFICACION_PUNTO' };
      const malMarcado = { mascaraRespuesta: 32, resultado: 'ERROR' };
      const conError = { mascaraRespuesta: 5, resultado: 'FALTANTE' };
      const sinCambio = async (datos: Datos[]) => {
        const antes = await todo();
        for (const dato of datos) expect((await enviar(practica, dato)).statusCode).toBe(201);
        expect(await todo()).toEqual(antes);
      };

      await sinCambio([
        acierto('u', conError),
        acierto('punto-1', malMarcado),
        acierto('punto-1', deIdentificar),
        acierto('punto-1', { ...deIdentificar, ...malMarcado }),
        reconocimiento('u', 'u'),
        reconocimiento('u', 'v'),
      ]);
      await acertarTodos(practica, ['u', 'punto-1']);
      await sinCambio([acierto('u', conError), acierto('punto-1', malMarcado)]);
      expect(await intentos()).toBe(10);
    });

    it('casos 391 y 397: con todas acertadas se aprueba, en la fecha y la sesión de la última', async () => {
      const signos = deModulo('M3');
      expect(signos).toEqual(['u', 'v', 'x', 'y', 'z', 'ñ', 'w']);
      const practica = await abierta();
      const en = await fijar(practica);
      await presentarTodos(practica, signos, enMinuto(110));
      await acertarTodos(practica, signos.slice(0, 5), enMinuto(120));
      await acertarTodos(practica, ['ñ'], enMinuto(130));
      expect(await fase('ESCRITURA')).toMatchObject({ estado: 'EN_CURSO' });

      await acertarTodos(practica, ['w'], enMinuto(140));

      expect(await fase('ESCRITURA')).toMatchObject({
        estado: 'APROBADO',
        fechaInicio: en(120),
        fechaAprobacion: en(140),
        sesionAprobacionId: practica,
      });
    });

    it('casos 389 y 396: el repaso de un módulo aprobado no cambia su progreso', async () => {
      const practica = await abierta();
      const en = await fijar(practica);
      const deEste = { usuarioId: estudiante, moduloId: modulos.M3! };
      const signos = await db.moduloSimbolo.findMany({ where: { moduloId: modulos.M3 } });
      await db.progresoSignoModulo.createMany({
        data: signos.map(({ simboloId }) => ({
          ...deEste,
          simboloId,
          presentado: true,
          primeraPresentacionEn: en(110),
          acertadoEscritura: true,
          actualizadoEn: en(140),
        })),
      });
      await db.progresoModulo.createMany({
        data: (['LECTURA', 'ESCRITURA'] as const).map((nombre) => ({
          ...deEste,
          fase: nombre,
          estado: 'APROBADO' as const,
          fechaInicio: en(110),
          fechaAprobacion: en(140),
          sesionAprobacionId: practica,
        })),
      });
      const aprobada = await todo();

      const repaso = await abierta();
      await acertarTodos(repaso, ['u', 'w']);
      await enviar(repaso, acierto('u', { mascaraRespuesta: 5, resultado: 'FALTANTE' }));
      await presentarTodos(repaso, ['u']);
      // También uno más antiguo que llega tarde.
      await acertarTodos(practica, ['w'], enMinuto(105));
      expect(await todo()).toEqual(aprobada);
      expect(await intentos()).toBe(4);
    });

    it('caso 396: un acierto quita la marca de pendiente de repaso', async () => {
      const practica = await abierta();
      await acertarTodos(practica, ['u', 'v']);
      await db.progresoSignoModulo.updateMany({
        where: { usuarioId: estudiante },
        data: { pendienteRepaso: true },
      });

      await acertarTodos(practica, ['u']);

      expect(await progreso('u')).toMatchObject({ pendienteRepaso: false });
      expect(await progreso('v')).toMatchObject({ pendienteRepaso: true });
    });

    it('caso 392: el módulo 0 se aprueba con los seis dictados, aunque falten presentaciones', async () => {
      const signos = deModulo('M0');
      const practica = await abierta();
      await presentarTodos(practica, ['punto-1'], { moduloId: modulos.M0 });
      await acertarTodos(practica, signos.slice(0, -1));
      // Identificarlo no es marcarlo.
      await enviar(practica, acierto('punto-6', { actividad: 'IDENTIFICACION_PUNTO' }));
      expect(await fase('ESCRITURA', 'M0')).toMatchObject({ estado: 'EN_CURSO' });

      await acertarTodos(practica, signos.slice(-1));

      expect(await fase('ESCRITURA', 'M0')).toMatchObject({
        estado: 'APROBADO',
        sesionAprobacionId: practica,
      });
      expect(await fase('LECTURA', 'M0')).toMatchObject({ estado: 'EN_CURSO' });
    });

    it('caso 393: si el último llega tarde, la fecha y la sesión son de la que la completó', async () => {
      const signos = deModulo('M3');
      const primera = await abierta();
      const en = await fijar(primera);
      await presentarTodos(primera, signos, enMinuto(101));
      await acertarTodos(primera, signos.slice(2), enMinuto(110));
      const segunda = await abierta();
      const { fechaInicio } = await guardada(segunda);
      await acertarTodos(segunda, ['v']);
      // Otro más reciente de una ya acertada no la completa.
      await acertarTodos(segunda, ['x'], { desdeInicioMs: 9000 });

      await acertarTodos(primera, ['u'], enMinuto(120));

      expect(await fase('ESCRITURA')).toMatchObject({
        estado: 'APROBADO',
        fechaInicio: en(110),
        fechaAprobacion: new Date(fechaInicio.getTime() + 1000),
        sesionAprobacionId: segunda,
      });
    });

    it('caso 394: si falta una presentación no se aprueba, y al llegar se aprueba', async () => {
      const signos = deModulo('M3');
      const practica = await abierta();
      const en = await fijar(practica);
      await presentarTodos(practica, signos.slice(1), enMinuto(110));
      await acertarTodos(practica, signos, enMinuto(120));
      expect(await fase('ESCRITURA')).toMatchObject({ estado: 'EN_CURSO' });

      await presentarTodos(practica, ['u'], enMinuto(115));

      expect(await fase('LECTURA')).toMatchObject({ estado: 'APROBADO', fechaAprobacion: en(115) });
      expect(await fase('ESCRITURA')).toMatchObject({
        estado: 'APROBADO',
        fechaAprobacion: en(120),
        sesionAprobacionId: practica,
      });
    });

    it('caso 395: cuenta en su módulo aunque el anterior no esté aprobado, y no lo aprueba', async () => {
      const practica = await abierta();
      await presentarTodos(practica, deModulo('M3'));
      await acertarTodos(practica, deModulo('M3'));

      const { avance } = await ver(practica);

      expect(avance.map((m: Datos) => [m.codigo, m.aprobado])).toEqual([
        ['M0', false],
        ['M1', false],
        ['M2', false],
        ['M3', true],
      ]);
    });

    it('caso 398: una sesión de prueba avanza solo en la cuenta ficticia', async () => {
      const prueba = await guardarPersona(['ESTUDIANTE'], { esCuentaPrueba: true });
      const token = await entrar(await guardarPersona(['ADMINISTRADOR']));
      const practica = await abierta({ finalidad: 'PRUEBA', estudianteId: prueba }, token);

      expect((await presentar(practica, {}, token)).statusCode).toBe(204);
      expect((await enviar(practica, acierto(), token)).statusCode).toBe(201);

      expect(await progreso('u', prueba)).toMatchObject({
        presentado: true,
        acertadoEscritura: true,
      });
      expect(await todo()).toEqual([[], []]);
    });

    it('caso 412: los intentos guardados antes de que existiera el avance también cuentan', async () => {
      const signos = deModulo('M3');
      const practica = await abierta();
      const en = await fijar(practica);
      await acertarTodos(practica, signos.slice(1), enMinuto(120));
      await acertarTodos(practica, deModulo('M0'), enMinuto(120));
      // Como los dejó la versión anterior: solo los intentos.
      await db.progresoModulo.deleteMany({ where: { usuarioId: estudiante } });
      await db.progresoSignoModulo.deleteMany({ where: { usuarioId: estudiante } });

      const [m0, , , m3] = (await ver(practica)).avance;
      expect(m0.aprobado).toBe(true);
      expect(m3.signos.map((s: Datos) => s.acertado)).toEqual(signos.map((s) => s !== 'u'));
      await presentarTodos(practica, signos, enMinuto(130));
      await acertarTodos(practica, ['u'], enMinuto(110));

      expect(await fase('ESCRITURA')).toMatchObject({
        estado: 'APROBADO',
        fechaInicio: en(110),
        fechaAprobacion: en(120),
      });
      for (const signo of signos)
        expect(await progreso(signo)).toMatchObject({ acertadoEscritura: true });
    });
  });

  describe('avance al abrir', () => {
    it('casos 401, 402 y 404: sin práctica, todos los módulos en orden y sin nada hecho', async () => {
      const id = randomUUID();

      const r = await abrir({ id });

      expect(r.statusCode).toBe(201);
      expect(r.json().avance).toEqual(
        MODULOS.map(({ codigo, nombre }) => ({
          id: modulos[codigo],
          codigo,
          nombre,
          lecturaCompleta: false,
          aprobado: false,
          signos: deModulo(codigo).map((signo) => ({ signo, presentado: false, acertado: false })),
        })),
      );
    });

    it('casos 401 y 406: abrir, repetir la apertura o pedir la sesión traen el avance al día', async () => {
      const id = randomUUID();
      await abrir({ id });
      await presentarTodos(id, deModulo('M3'));
      await acertarTodos(id, ['v']);

      const repetida = await abrir({ id });
      const recargada = await ver(id);
      const siguiente = await abrir();
      const terminada = await ver(id);

      expect([repetida.statusCode, siguiente.statusCode]).toEqual([200, 201]);
      expect(terminada.terminada).toBe(true);
      for (const { avance } of [repetida.json(), recargada, siguiente.json(), terminada])
        expect(avance[3]).toMatchObject({
          codigo: 'M3',
          lecturaCompleta: true,
          aprobado: false,
          signos: deModulo('M3').map((signo) => ({
            signo,
            presentado: true,
            acertado: signo === 'v',
          })),
        });

      // El de una sesión que ya terminó es el de hoy.
      await acertarTodos(siguiente.json().id, ['w']);
      const { avance } = await ver(id);
      expect(avance[3].signos.at(-1)).toEqual({ signo: 'w', presentado: true, acertado: true });
    });

    it('caso 403: con todos aprobados, todos aparecen aprobados', async () => {
      const practica = await abierta();
      for (const modulo of ['M0', 'M1', 'M2', 'M3']) {
        const deEse = { moduloId: modulos[modulo] };
        await presentarTodos(practica, deModulo(modulo), deEse);
        await acertarTodos(practica, deModulo(modulo), deEse);
      }

      const { avance } = await ver(practica);

      for (const { lecturaCompleta, aprobado } of avance)
        expect([lecturaCompleta, aprobado]).toEqual([true, true]);
    }, 20_000);

    it('caso 405: es uno solo por estudiante, y no dice con quién practicó', async () => {
      const deUno = await abierta();
      await presentarTodos(deUno, ['u']);
      await acertarTodos(deUno, ['u']);
      await cerrar(deUno);
      await vincular(estudiante, otroTutor);
      const { id: metodologiaId } = await db.metodologia.findFirstOrThrow({
        where: { esPredeterminada: true },
      });
      await db.grupo.create({
        data: {
          nombre: 'Grupo A',
          tutorId: otroTutor,
          metodologiaId,
          fechaCreacion: new Date(),
          miembros: { create: { usuarioId: estudiante, fechaIngreso: new Date() } },
        },
      });

      const r = await abrir({}, deOtroTutor);

      expect(r.json().grupo).toBeDefined();
      expect(r.json().avance[3].signos[0]).toEqual({
        signo: 'u',
        presentado: true,
        acertado: true,
      });
      for (const dato of [tutor, deUno]) expect(r.body).not.toContain(dato);
      // El de otro estudiante no se mezcla.
      const otro = await guardarPersona(['ESTUDIANTE']);
      await vincular(otro);
      const deOtro = (await abrir({ estudianteId: otro })).json().avance[3].signos[0];
      expect(deOtro).toEqual({ signo: 'u', presentado: false, acertado: false });
    });
  });

  describe('carreras y fallos', () => {
    const serviciosEn = (tx: Tx) => {
      const base = baseEn(tx);
      const contenidos = new ContenidosService(base);
      const practicas = new SesionesPracticaService(
        base,
        identidad,
        contenidos,
        new GruposService(base, identidad),
        app.get(CodigosDeSesion, { strict: false }),
      );
      return [base, practicas, contenidos] as const;
    };
    const guardarEn = (practica: string, datos: Datos) => (tx: Tx) =>
      new IntentosService(...serviciosEn(tx)).guardar(practica, tutor, esquemaIntento.parse(datos));
    const presentarEn = (practica: string, cambios: Datos) => (tx: Tx) =>
      new PresentacionesService(...serviciosEn(tx)).guardar(
        practica,
        tutor,
        presentacion(cambios) as never,
      );

    it('caso 399: los dos últimos aciertos a la vez, se aprueba una sola vez', async () => {
      const signos = deModulo('M3');
      const practica = await abierta();
      const en = await fijar(practica);
      await presentarTodos(practica, signos, enMinuto(101));
      await acertarTodos(practica, signos.slice(2), enMinuto(110));

      await enCarrera(
        db,
        guardarEn(practica, acierto('u', enMinuto(130))),
        guardarEn(practica, acierto('v', enMinuto(120))),
      );

      expect(await fase('ESCRITURA')).toMatchObject({
        estado: 'APROBADO',
        fechaAprobacion: en(130),
        sesionAprobacionId: practica,
      });
    });

    it.each([true, false])(
      'caso 411: la última presentación y el último acierto a la vez (presentación primero: %s)',
      async (presentacionPrimero) => {
        const signos = deModulo('M3');
        const practica = await abierta();
        const en = await fijar(practica);
        await presentarTodos(practica, signos.slice(1), enMinuto(101));
        await acertarTodos(practica, signos.slice(1), enMinuto(110));
        const deLectura = presentarEn(practica, { signo: 'u', ...enMinuto(115) });
        const deEscritura = guardarEn(practica, acierto('u', enMinuto(120)));

        if (presentacionPrimero) await enCarrera(db, deLectura, deEscritura);
        else await enCarrera(db, deEscritura, deLectura);

        expect(await fase('LECTURA')).toMatchObject({
          estado: 'APROBADO',
          fechaAprobacion: en(115),
        });
        expect(await fase('ESCRITURA')).toMatchObject({
          estado: 'APROBADO',
          fechaAprobacion: en(120),
        });
      },
    );

    it('caso 400: si falla el cambio del avance, tampoco queda el intento ni el uso', async () => {
      const practica = await abierta();
      const datos = acierto();
      const antes = await guardada(practica);
      const real = db.$transaction.bind(db) as (
        trabajo: (tx: Tx) => Promise<unknown>,
        opciones?: object,
      ) => Promise<unknown>;
      const fallar = () => Promise.reject(new Error(`Falla ficticia de ${NOMBRE}: ACIERTO`));
      const conFalla = (tx: Tx) =>
        new Proxy(tx, {
          get: (cliente, nombre) =>
            nombre === 'progresoModulo'
              ? new Proxy(cliente.progresoModulo, {
                  get: (tabla, operacion) =>
                    operacion === 'upsert' ? fallar : Reflect.get(tabla, operacion),
                })
              : Reflect.get(cliente, nombre),
        });
      vi.spyOn(db, '$transaction').mockImplementation(((
        trabajo: (tx: Tx) => Promise<unknown>,
        opciones?: object,
      ) => real((tx) => trabajo(conFalla(tx)), opciones)) as never);

      const respuestas = [await enviar(practica, datos), await presentar(practica)];

      vi.restoreAllMocks();
      expect(respuestas.map((r) => r.statusCode)).toEqual([500, 500]);
      expect(await intentos()).toBe(0);
      expect(await todo()).toEqual([[], []]);
      expect(await guardada(practica)).toEqual(antes);
      expect((await enviar(practica, datos)).statusCode).toBe(201);
    });
  });
});
