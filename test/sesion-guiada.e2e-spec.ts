import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { vi } from 'vitest';
import type { NombreRol } from '../src/comun/roles.js';
import { SesionesService } from '../src/identidad/sesiones.service.js';
import { crearApp } from './soporte/crear-app.js';

// Sin base real: la sesión se simula y ninguna prueba llega a cambiar datos. Lo demás se prueba en
// `test/bd/sesion-guiada.bd-spec.ts`.
const PRACTICAS = '/v1/sesiones-practica';
const SIN_ESTUDIANTE = 'No encontramos a ese estudiante. Vuelva a la lista y elíjalo otra vez.';
const SIN_GRUPO = 'No encontramos ese grupo. Vuelva a la lista de grupos y elíjalo otra vez.';
const SIN_PRACTICA = 'Esta práctica ya no está disponible. Vuelva a la lista de estudiantes.';
const NO_SE_ABRIO =
  'No se pudo abrir la práctica. Vuelva a la lista de estudiantes e inténtelo otra vez.';
const SIN_MODO =
  'Elija cómo quiere oír el sitio: con su lector de pantalla o con la voz del sitio.';
const SOLO_ADMINISTRADOR =
  'Solo un administrador puede abrir una sesión de prueba o indicar un tutor acompañante. Abra una práctica ' +
  'ordinaria sin acompañante.';
const SOLO_EL_TUTOR =
  'Solo el tutor del estudiante puede abrir una práctica ordinaria. Si quiere probar el sistema, elija una ' +
  'cuenta de prueba y abra una sesión de prueba.';
const SIN_TIEMPO = 'Escriba el tiempo de cierre en segundos, sin decimales, de 1 a 30.';
const SIN_DATOS = 'Faltan los datos o no tienen el formato esperado. Revíselos e intente de nuevo.';

describe('Sesión guiada (RF-45, RF-39a, RF-29)', () => {
  let app: NestFastifyApplication;
  const consultas: string[] = [];
  const practica = `${PRACTICAS}/${randomUUID()}`;
  const DATOS = { id: randomUUID(), estudianteId: randomUUID(), modoNarracion: 'VOZ_SITIO' };
  const PRUEBA = { ...DATOS, finalidad: 'PRUEBA' };

  beforeAll(async () => {
    app = await crearApp({ consultas });
  });
  afterAll(() => app?.close());
  beforeEach(() => {
    consultas.length = 0;
    entrarComo(['TUTOR']);
  });
  afterEach(() => vi.restoreAllMocks());

  function entrarComo(roles: NombreRol[]) {
    const sesiones = app.get(SesionesService, { strict: false });
    const ahora = new Date();
    vi.spyOn(sesiones, 'registrarActividad').mockResolvedValue(ahora);
    vi.spyOn(sesiones, 'buscar').mockResolvedValue({
      id: randomUUID(),
      usuario: { id: randomUUID(), nombre: 'Ana' },
      roles,
      ultimaActividadEn: ahora,
      venceEn: ahora,
    });
  }
  type Metodo = 'GET' | 'POST' | 'PATCH';
  const pedir = (
    method: Metodo,
    url: string,
    payload?: object,
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method,
      url,
      payload,
      headers: { cookie: '__Host-sesion_acceso=token-ficticio', ...headers },
    });

  const OPERACIONES: [string, Metodo, string, object?][] = [
    ['abrir una práctica', 'POST', PRACTICAS, DATOS],
    ['ver una práctica', 'GET', practica],
    ['informar actividad', 'POST', `${practica}/actividad`],
    ['cerrar una práctica', 'POST', `${practica}/cierre`],
    ['informar desconexiones', 'POST', `${practica}/desconexiones`, { total: 1 }],
    ['ajustar una práctica', 'PATCH', practica, { tiempoCierreS: 5 }],
  ];

  it.each(OPERACIONES)(
    'caso 258: %s exige la sesión de un tutor o de un administrador',
    async (_caso, metodo, url, datos) => {
      vi.restoreAllMocks();
      const sinSesion = await app.inject({ method: metodo, url, payload: datos });
      consultas.length = 0;
      entrarComo(['ESTUDIANTE']);
      const deEstudiante = await pedir(metodo, url, datos);

      expect([sinSesion.statusCode, deEstudiante.statusCode]).toEqual([401, 403]);
      expect(consultas).toEqual([]);
    },
  );

  it('casos 298 y 299: primero la sesión, después el rol y después la forma de los datos', async () => {
    const MAL = { ...DATOS, id: 'valor-raro' };
    vi.restoreAllMocks();
    const sinSesion = await app.inject({ method: 'POST', url: PRACTICAS, payload: MAL });
    consultas.length = 0;
    entrarComo(['ESTUDIANTE']);
    const deEstudiante = await pedir('POST', PRACTICAS, MAL);
    // Tampoco podría abrir una ordinaria, pero antes va la forma.
    entrarComo(['ADMINISTRADOR']);
    const deAdministrador = await pedir('POST', PRACTICAS, {
      ...DATOS,
      tutorAcompananteId: randomUUID(),
    });

    const respuestas = [sinSesion, deEstudiante, deAdministrador];
    expect(respuestas.map((r) => r.statusCode)).toEqual([401, 403, 400]);
    expect(consultas).toEqual([]);
  });

  it.each<[string, NombreRol, object, string]>([
    ['caso 252: un administrador abre una ordinaria', 'ADMINISTRADOR', DATOS, SOLO_EL_TUTOR],
    [
      'caso 252: también si dice la finalidad',
      'ADMINISTRADOR',
      { ...DATOS, finalidad: 'ORDINARIA' },
      SOLO_EL_TUTOR,
    ],
    ['caso 298: un tutor pide una prueba', 'TUTOR', PRUEBA, SOLO_ADMINISTRADOR],
    [
      'caso 298: un tutor dice quién acompaña',
      'TUTOR',
      { ...PRUEBA, tutorAcompananteId: randomUUID() },
      SOLO_ADMINISTRADOR,
    ],
  ])('%s: 403, sin consultar la base', async (_caso, rol, datos, detalle) => {
    entrarComo([rol]);

    const r = await pedir('POST', PRACTICAS, datos);

    expect([r.statusCode, r.json().detail]).toEqual([403, detalle]);
    expect(consultas).toEqual([]);
  });

  it.each(OPERACIONES.filter(([, metodo]) => metodo !== 'GET'))(
    'caso 258: %s desde otro origen responde 403',
    async (_caso, metodo, url, datos) => {
      const r = await pedir(metodo, url, datos, {
        origin: 'http://ajeno.test',
        'sec-fetch-site': 'cross-site',
      });

      expect(r.statusCode).toBe(403);
      expect(r.json().detail).toContain('sitio no autorizado');
      expect(consultas).toEqual([]);
    },
  );

  const falta = (campo: string, mensaje: string) => ({ campo, mensaje });
  const DE_MAS = falta(
    'cuerpo',
    'Se envió un dato que no se esperaba. Revise los datos e intente de nuevo.',
  );
  it.each<[string, object | undefined, object[]]>([
    [
      'falta el cuerpo',
      undefined,
      [
        falta(
          'cuerpo',
          'Faltan los datos o no tienen el formato esperado. Revíselos e intente de nuevo.',
        ),
      ],
    ],
    [
      'faltan los datos',
      {},
      [
        falta('id', NO_SE_ABRIO),
        falta('estudianteId', SIN_ESTUDIANTE),
        falta('modoNarracion', SIN_MODO),
      ],
    ],
    ['el identificador está mal', { ...DATOS, id: 'valor-raro' }, [falta('id', NO_SE_ABRIO)]],
    [
      'el estudiante está mal',
      { ...DATOS, estudianteId: 'valor-raro' },
      [falta('estudianteId', SIN_ESTUDIANTE)],
    ],
    ['el grupo está mal', { ...DATOS, grupoId: 'valor-raro' }, [falta('grupoId', SIN_GRUPO)]],
    [
      'el modo de narración está mal',
      { ...DATOS, modoNarracion: 'valor-raro' },
      [falta('modoNarracion', SIN_MODO)],
    ],
    [
      'la confirmación no es sí o no',
      { ...DATOS, cerrarAbierta: 'valor-raro' },
      [falta('cerrarAbierta', 'Revise este dato.')],
    ],
    // Caso 253.
    [
      'pide una investigación',
      { ...DATOS, finalidad: 'INVESTIGACION' },
      [falta('finalidad', 'Elija si es una práctica ordinaria o una sesión de prueba.')],
    ],
    ['sobra un campo', { ...DATOS, 'valor-raro': 1 }, [DE_MAS]],
    // Casos 298 y 299: van antes del 403 por la finalidad, porque quien pide es un tutor.
    [
      'una prueba trae un grupo',
      { ...PRUEBA, grupoId: randomUUID() },
      [
        falta(
          'grupoId',
          'Una sesión de prueba no lleva grupo. Quite el grupo e inténtelo otra vez.',
        ),
      ],
    ],
    ...[DATOS, { ...DATOS, finalidad: 'ORDINARIA' }].map((datos): [string, object, object[]] => [
      'una ordinaria trae acompañante',
      { ...datos, tutorAcompananteId: randomUUID() },
      [
        falta(
          'tutorAcompananteId',
          'Una práctica ordinaria no lleva tutor acompañante. Quítelo e inténtelo otra vez.',
        ),
      ],
    ]),
    [
      'el acompañante está mal',
      { ...PRUEBA, tutorAcompananteId: 'valor-raro' },
      [
        falta(
          'tutorAcompananteId',
          'Esa persona no puede acompañar la práctica. Elija a un tutor de la lista.',
        ),
      ],
    ],
  ])(
    'casos 253, 257 y 299: si %s, 400 sin repetirlo ni consultar la base',
    async (_caso, datos, errores) => {
      const r = await pedir('POST', PRACTICAS, datos);

      expect(r.statusCode).toBe(400);
      expect(r.json().errores).toEqual(errores);
      expect(r.body).not.toContain('valor-raro');
      expect(consultas).toEqual([]);
    },
  );

  it.each<[string, unknown, object[]]>([
    ['es negativo', { total: -1 }, [falta('total', 'Revise este dato.')]],
    ['no es entero', { total: 1.5 }, [falta('total', 'Revise este dato.')]],
    ['pasa de 32 767', { total: 32_768 }, [falta('total', 'Revise este dato.')]],
    ['no es un número', { total: 'valor-raro' }, [falta('total', 'Revise este dato.')]],
    ['falta', {}, [falta('total', 'Revise este dato.')]],
    ['trae otro dato', { total: 1, 'valor-raro': 1 }, [DE_MAS]],
  ])('caso 305: si el total de desconexiones %s, 400', async (_caso, datos, errores) => {
    const r = await pedir('POST', `${practica}/desconexiones`, datos as object);

    expect(r.statusCode).toBe(400);
    expect(r.json().errores).toEqual(errores);
    expect(r.body).not.toContain('valor-raro');
    expect(consultas).toEqual([]);
  });

  it.each<[string, object | undefined, object[]]>([
    ['308: viene vacía', {}, [falta('cuerpo', SIN_DATOS)]],
    ['308: no trae cuerpo', undefined, [falta('cuerpo', SIN_DATOS)]],
    ...[0, 31, 2.5, 'valor-raro', null].map((tiempoCierreS): [string, object, object[]] => [
      `308: el tiempo es ${tiempoCierreS}`,
      { tiempoCierreS },
      [falta('tiempoCierreS', SIN_TIEMPO)],
    ]),
    [
      '309: el modo de narración está mal',
      { modoNarracion: 'valor-raro' },
      [falta('modoNarracion', SIN_MODO)],
    ],
    // Casos 301 y 310: se fijan al abrir y no se pueden cambiar.
    ...(
      [
        ['310', { modoEscritura: 'FORMACION' }],
        ['310', { orientacionBotones: 'PIZARRA' }],
        ['310', { anunciarPunto: true }],
        ['301', { finalidad: 'PRUEBA' }],
        ['301', { estudianteId: randomUUID() }],
        ['301', { grupoId: randomUUID() }],
      ] as const
    ).map(([caso, dato]): [string, object, object[]] => [
      `${caso}: trae ${Object.keys(dato)[0]}`,
      { tiempoCierreS: 5, ...dato },
      [DE_MAS],
    ]),
  ])('ajustes, caso %s: 400 sin consultar la base', async (_caso, datos, errores) => {
    const r = await pedir('PATCH', practica, datos);

    expect(r.statusCode).toBe(400);
    expect(r.json().errores).toEqual(errores);
    expect(r.body).not.toContain('valor-raro');
    expect(consultas).toEqual([]);
  });

  it.each<[Metodo, string, object?]>([
    ['GET', ''],
    ['POST', '/actividad'],
    ['POST', '/cierre'],
    ['POST', '/desconexiones', { total: 1 }],
    ['PATCH', '', { tiempoCierreS: 5 }],
  ])('caso 262: %s %s con un identificador mal escrito, 400', async (metodo, resto, datos) => {
    const r = await pedir(metodo, `${PRACTICAS}/valor-raro${resto}`, datos);

    expect(r.statusCode).toBe(400);
    expect(r.json().errores).toEqual([falta('id', SIN_PRACTICA)]);
    expect(consultas).toEqual([]);
  });

  it('caso 293: el contrato describe las seis operaciones y los motivos', async () => {
    const { paths, components } = (await app.inject({ method: 'GET', url: '/docs-json' })).json();
    const { schemas } = components;
    const abrir = paths[PRACTICAS].post;
    const ver = paths[`${PRACTICAS}/{id}`].get;
    const avisar = paths[`${PRACTICAS}/{id}/actividad`].post;
    const cerrar = paths[`${PRACTICAS}/{id}/cierre`].post;
    const desconectar = paths[`${PRACTICAS}/{id}/desconexiones`].post;
    const ajustar = paths[`${PRACTICAS}/{id}`].patch;
    const todas = [abrir, ver, avisar, cerrar, desconectar, ajustar];

    for (const { summary, security } of todas) {
      expect(summary).toBeTruthy();
      expect(security).toEqual([{ cookie: [] }]);
    }
    expect(todas.map(({ responses }) => Object.keys(responses).sort())).toEqual([
      ['200', '201', '400', '401', '403', '404', '409'],
      ['200', '400', '401', '403', '404'],
      ['204', '400', '401', '403', '404', '409'],
      ['204', '400', '401', '403', '404'],
      ['204', '400', '401', '403', '404'],
      ['204', '400', '401', '403', '404', '409'],
    ]);
    const PRACTICA = { $ref: '#/components/schemas/PracticaAbierta' };
    for (const respuesta of [abrir.responses['200'], abrir.responses['201'], ver.responses['200']])
      expect(respuesta.content['application/json'].schema).toEqual(PRACTICA);
    // Caso 241.
    expect(Object.keys(schemas.PracticaAbierta.properties)).toEqual([
      'id',
      'codigo',
      'finalidad',
      'estudiante',
      'grupo',
      'metodologia',
      'preferencias',
      'desconexiones',
      'inicio',
      'transcurridoMs',
      'terminada',
    ]);
    expect(schemas.PracticaAbierta.required).not.toContain('grupo');
    expect(schemas.DatosDeApertura).toMatchObject({
      required: ['id', 'estudianteId', 'modoNarracion'],
      additionalProperties: false,
    });
    expect(schemas.DatosDeApertura.properties.finalidad.enum).toEqual(['ORDINARIA', 'PRUEBA']);
    expect(schemas.TotalDeDesconexiones).toMatchObject({
      required: ['total'],
      properties: { total: { type: 'integer', minimum: 0, maximum: 32_767 } },
    });
    expect(schemas.AjustesDeLaPractica).toMatchObject({
      properties: { tiempoCierreS: { type: 'integer', minimum: 1, maximum: 30 } },
      minProperties: 1,
      additionalProperties: false,
    });
    const conflicto = abrir.responses['409'].content['application/problem+json'].schema;
    expect(conflicto.properties.motivo.enum).toEqual(['ELEGIR_GRUPO', 'PRACTICA_ABIERTA']);
    expect(conflicto.required).not.toContain('motivo');
  });
});
