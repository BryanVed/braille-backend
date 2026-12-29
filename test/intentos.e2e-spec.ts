import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { vi } from 'vitest';
import type { NombreRol } from '../src/comun/roles.js';
import { SesionesService } from '../src/identidad/sesiones.service.js';
import { crearApp } from './soporte/crear-app.js';

// Sin base real: la sesión se simula y ninguna prueba guarda datos. Lo demás se prueba en
// `test/bd/intentos.bd-spec.ts`.
const SIN_PRACTICA = 'Esta práctica ya no está disponible. Vuelva a la lista de estudiantes.';
const REVISE = 'Revise este dato.';
const DE_MAS = 'Se envió un dato que no se esperaba. Revise los datos e intente de nuevo.';
const SIN_DATOS = 'Faltan los datos o no tienen el formato esperado. Revíselos e intente de nuevo.';
/** El entero mayor que admite la columna. */
const MAXIMO = 2_147_483_647;

describe('Intentos (RF-23, RF-29)', () => {
  let app: NestFastifyApplication;
  const consultas: string[] = [];
  const url = `/v1/sesiones-practica/${randomUUID()}/intentos`;

  type Datos = Record<string, unknown>;
  const COMUN = {
    id: randomUUID(),
    moduloId: randomUUID(),
    signoEsperado: 'd',
    mascaraEsperada: 25,
    resultado: 'ACIERTO',
    desdeInicioMs: 5000,
    duracionMs: 1200,
  };
  const ESCRITURA = {
    ...COMUN,
    actividad: 'ESCRITURA_SIGNO',
    mascaraRespuesta: 25,
    origen: 'BOTONES',
    orientacion: 'PIZARRA',
    modo: 'FORMACION',
    tiempoCierreS: 3,
  };
  const { tiempoCierreS: _, ...SIN_CIERRE } = ESCRITURA;
  const SIMULTANEO = {
    ...SIN_CIERRE,
    modo: 'SIMULTANEO',
    origen: 'TECLADO',
    orientacion: 'DIRECTA',
  };
  const PUNTO = {
    ...COMUN,
    actividad: 'DICTADO_PUNTO',
    signoEsperado: 'punto-3',
    mascaraEsperada: 4,
    mascaraRespuesta: 4,
    origen: 'BOTONES',
    orientacion: 'PIZARRA',
  };
  const IDENTIFICACION = { ...PUNTO, actividad: 'IDENTIFICACION_PUNTO' };
  const RECONOCIMIENTO = { ...COMUN, actividad: 'RECONOCIMIENTO_SIGNO', signoElegido: 'd' };
  const TODAS: [string, Datos][] = [
    ['una escritura', ESCRITURA],
    ['una escritura simultánea', SIMULTANEO],
    ['un punto dictado', PUNTO],
    ['un punto identificado', IDENTIFICACION],
    ['un reconocimiento', RECONOCIMIENTO],
  ];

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
  const enviar = (payload?: object, headers: Record<string, string> = {}, a = url) =>
    app.inject({
      method: 'POST',
      url: a,
      payload,
      headers: { cookie: '__Host-sesion_acceso=token-ficticio', ...headers },
    });
  const falta = (campo: string, mensaje = REVISE) => ({ campo, mensaje });
  async function rechaza(datos: object | undefined, errores: object[]) {
    const r = await enviar(datos);
    expect(r.statusCode).toBe(400);
    expect(r.json().errores).toEqual(errores);
    expect(r.body).not.toContain('valor-raro');
    expect(consultas).toEqual([]);
  }

  it('caso 326: exige la sesión de un tutor o de un administrador, desde el sitio', async () => {
    vi.restoreAllMocks();
    const sinSesion = await app.inject({ method: 'POST', url, payload: ESCRITURA });
    consultas.length = 0;
    entrarComo(['ESTUDIANTE']);
    // Primero el rol y después la forma.
    const deEstudiante = await enviar({ ...ESCRITURA, id: 'valor-raro' });
    entrarComo(['TUTOR']);
    const deOtroSitio = await enviar(ESCRITURA, {
      origin: 'http://ajeno.test',
      'sec-fetch-site': 'cross-site',
    });

    const respuestas = [sinSesion, deEstudiante, deOtroSitio];
    expect(respuestas.map((r) => r.statusCode)).toEqual([401, 403, 403]);
    expect(deOtroSitio.json().detail).toContain('sitio no autorizado');
    expect(consultas).toEqual([]);
  });

  it.each(TODAS)('casos 317 a 321: la forma de %s es válida', async (_caso, datos) => {
    await enviar(datos);

    // Pasó la validación: llegó a buscar la práctica, que la base simulada no tiene.
    expect(consultas).not.toEqual([]);
  });

  it.each(TODAS)('caso 331: a %s no le puede faltar ni sobrar un dato', async (_caso, datos) => {
    for (const campo of Object.keys(datos)) {
      const { [campo]: _quitado, ...resto } = datos;
      await rechaza(resto, [falta(campo)]);
      await rechaza({ ...datos, [campo]: null }, [falta(campo)]);
    }
    await rechaza({ ...datos, 'valor-raro': 1 }, [falta('cuerpo', DE_MAS)]);
    // El estudiante sale de la sesión y la hora la pone el servidor.
    await rechaza({ ...datos, estudianteId: randomUUID() }, [falta('cuerpo', DE_MAS)]);
    await rechaza({ ...datos, realizadoEn: new Date().toISOString() }, [falta('cuerpo', DE_MAS)]);
  });

  it.each<[string, object | undefined, object[]]>([
    ['no trae cuerpo', undefined, [falta('cuerpo', SIN_DATOS)]],
    ['la actividad no existe', { ...ESCRITURA, actividad: 'valor-raro' }, [falta('actividad')]],
    ['el identificador está mal', { ...ESCRITURA, id: 'valor-raro' }, [falta('id')]],
    ['el módulo está mal', { ...ESCRITURA, moduloId: 'valor-raro' }, [falta('moduloId')]],
    ...['', 'valor-raro-', '\0', 'a\n', 7].map((signoEsperado): [string, object, object[]] => [
      `el signo es ${JSON.stringify(signoEsperado)}`,
      { ...ESCRITURA, signoEsperado },
      [falta('signoEsperado')],
    ]),
    [
      'el signo elegido está mal',
      { ...RECONOCIMIENTO, signoElegido: '\0' },
      [falta('signoElegido')],
    ],
  ])('caso 331: si %s, 400 sin repetirlo', async (_caso, datos, errores) => {
    await rechaza(datos, errores);
  });

  it.each<[string, object]>([
    ['un reconocimiento con puntos marcados', { ...RECONOCIMIENTO, mascaraRespuesta: 25 }],
    ['un reconocimiento con origen', { ...RECONOCIMIENTO, origen: 'BOTONES' }],
    ['un reconocimiento con orientación', { ...RECONOCIMIENTO, orientacion: 'PIZARRA' }],
    ['una escritura con un signo elegido', { ...ESCRITURA, signoElegido: 'd' }],
    ['un punto con un signo elegido', { ...PUNTO, signoElegido: 'punto-3' }],
    ['un punto con modo', { ...PUNTO, modo: 'FORMACION' }],
    // Caso 337.
    ['un punto con tiempo de cierre', { ...IDENTIFICACION, tiempoCierreS: 3 }],
    ['un reconocimiento con tiempo de cierre', { ...RECONOCIMIENTO, tiempoCierreS: 3 }],
  ])('casos 332 y 337: %s, 400', async (_caso, datos) => {
    await rechaza(datos, [falta('cuerpo', DE_MAS)]);
  });

  it('caso 333: las máscaras son enteros de 1 a 63', async () => {
    for (const campo of ['mascaraEsperada', 'mascaraRespuesta']) {
      for (const mascara of [0, 64, -1, 2.5, 'valor-raro'])
        await rechaza({ ...ESCRITURA, [campo]: mascara }, [falta(campo)]);
      for (const mascara of [1, 63]) {
        consultas.length = 0;
        await enviar({ ...ESCRITURA, [campo]: mascara });
        expect(consultas).not.toEqual([]);
      }
      consultas.length = 0;
    }
  });

  it.each<[string, object]>([
    ['espejo en un punto', { ...PUNTO, resultado: 'ESPEJO' }],
    ['faltante en un reconocimiento', { ...RECONOCIMIENTO, resultado: 'FALTANTE' }],
    ['error en una letra', { ...ESCRITURA, resultado: 'ERROR' }],
    ['uno que no existe', { ...ESCRITURA, resultado: 'valor-raro' }],
  ])('caso 334: el resultado es %s, 400', async (_caso, datos) => {
    await rechaza(datos, [falta('resultado')]);
  });

  it('caso 335: el teclado nunca va en pizarra', async () => {
    for (const datos of [ESCRITURA, PUNTO, IDENTIFICACION])
      await rechaza({ ...datos, origen: 'TECLADO' }, [falta('orientacion')]);
  });

  it('caso 336: los botones no combinan pizarra y simultáneo', async () => {
    await rechaza({ ...SIMULTANEO, origen: 'BOTONES', orientacion: 'PIZARRA' }, [falta('modo')]);
  });

  it('caso 337: en formación, el tiempo de cierre va de 1 a 30 segundos', async () => {
    for (const tiempoCierreS of [undefined, 0, 31, 2.5, 'valor-raro'])
      await rechaza({ ...ESCRITURA, tiempoCierreS }, [falta('tiempoCierreS')]);
    await rechaza({ ...SIMULTANEO, tiempoCierreS: 3 }, [falta('tiempoCierreS')]);
  });

  it('caso 338: la celda en pantalla no es un origen', async () => {
    for (const datos of [ESCRITURA, PUNTO])
      await rechaza({ ...datos, origen: 'PANTALLA' }, [falta('origen')]);
  });

  it('caso 339: los tiempos son enteros que caben en la columna', async () => {
    for (const campo of ['desdeInicioMs', 'duracionMs']) {
      for (const tiempo of [-1, 1.5, MAXIMO + 1, 'valor-raro'])
        await rechaza({ ...ESCRITURA, [campo]: tiempo }, [falta(campo)]);
      for (const tiempo of [0, MAXIMO]) {
        consultas.length = 0;
        await enviar({ ...ESCRITURA, [campo]: tiempo });
        expect(consultas).not.toEqual([]);
      }
      consultas.length = 0;
    }
  });

  it('caso 372: una práctica con el identificador mal escrito, 400', async () => {
    const r = await enviar(ESCRITURA, {}, '/v1/sesiones-practica/valor-raro/intentos');

    expect(r.statusCode).toBe(400);
    expect(r.json().errores).toEqual([falta('id', SIN_PRACTICA)]);
    expect(consultas).toEqual([]);
  });

  it('caso 382: el contrato describe cada actividad y el motivo nuevo', async () => {
    const { paths, components } = (await app.inject({ method: 'GET', url: '/docs-json' })).json();
    const { schemas } = components;
    const operacion = paths['/v1/sesiones-practica/{id}/intentos'].post;

    expect(operacion.summary).toBeTruthy();
    expect(operacion.security).toEqual([{ cookie: [] }]);
    expect(Object.keys(operacion.responses).sort()).toEqual(
      ['200', '201', '400', '401', '403', '404', '409', '422'].sort(),
    );
    for (const codigo of ['200', '201'])
      expect(operacion.responses[codigo].content['application/json'].schema).toEqual({
        $ref: '#/components/schemas/IntentoGuardado',
      });
    expect(Object.keys(schemas.IntentoGuardado.properties)).toEqual(['id']);

    const { oneOf } = schemas.DatosDelIntento;
    const formas: Datos[] = oneOf.map(
      ({ $ref }: { $ref: string }) => schemas[$ref.split('/').at(-1)!],
    );
    const campos = Object.fromEntries(
      formas.map((forma) => {
        const propiedades = forma.properties as Record<string, { enum?: string[]; const?: string }>;
        const { enum: valores, const: unico } = propiedades.actividad!;
        expect(forma.additionalProperties).toBe(false);
        return [String(valores ?? unico), [Object.keys(propiedades), forma.required]];
      }),
    );
    const sinEl = (datos: object, campo: string) => Object.keys(datos).filter((c) => c !== campo);
    const conjunto = (nombres: unknown) => new Set(nombres as string[]);
    for (const [actividad, datos, requeridos] of [
      ['ESCRITURA_SIGNO', ESCRITURA, sinEl(ESCRITURA, 'tiempoCierreS')],
      ['RECONOCIMIENTO_SIGNO', RECONOCIMIENTO, Object.keys(RECONOCIMIENTO)],
      ['IDENTIFICACION_PUNTO,DICTADO_PUNTO', PUNTO, Object.keys(PUNTO)],
    ] as const) {
      const [propiedades, required] = campos[actividad]!;
      expect(conjunto(propiedades)).toEqual(conjunto(Object.keys(datos)));
      expect(conjunto(required)).toEqual(conjunto(requeridos));
    }

    const conflicto = operacion.responses['409'].content['application/problem+json'].schema;
    expect(conflicto.properties.motivo.enum).toEqual(['PRACTICA_TERMINADA']);
    expect(conflicto.required).not.toContain('motivo');
    const incoherente = operacion.responses['422'].content['application/problem+json'].schema;
    expect(incoherente.required).toContain('errores');
  });
});
