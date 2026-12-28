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

describe('Sesión guiada (RF-45, RF-39a, RF-29)', () => {
  let app: NestFastifyApplication;
  const consultas: string[] = [];
  const practica = `${PRACTICAS}/${randomUUID()}`;
  const DATOS = { id: randomUUID(), estudianteId: randomUUID(), modoNarracion: 'VOZ_SITIO' };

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
  type Metodo = 'GET' | 'POST';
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
  ];

  it.each(OPERACIONES)(
    'casos 252 y 258: %s exige la sesión de un tutor',
    async (_caso, metodo, url, datos) => {
      vi.restoreAllMocks();
      const sinSesion = await app.inject({ method: metodo, url, payload: datos });
      consultas.length = 0;
      const respuestas = [sinSesion.statusCode];
      for (const rol of ['ESTUDIANTE', 'ADMINISTRADOR'] as const) {
        entrarComo([rol]);
        respuestas.push((await pedir(metodo, url, datos)).statusCode);
      }

      expect(respuestas).toEqual([401, 403, 403]);
      expect(consultas).toEqual([]);
    },
  );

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
    ['pide una investigación', { ...DATOS, finalidad: 'INVESTIGACION' }, [DE_MAS]],
    ['sobra un campo', { ...DATOS, 'valor-raro': 1 }, [DE_MAS]],
  ])(
    'casos 253 y 257: si %s, 400 sin repetirlo ni consultar la base',
    async (_caso, datos, errores) => {
      const r = await pedir('POST', PRACTICAS, datos);

      expect(r.statusCode).toBe(400);
      expect(r.json().errores).toEqual(errores);
      expect(r.body).not.toContain('valor-raro');
      expect(consultas).toEqual([]);
    },
  );

  it.each<[Metodo, string]>([
    ['GET', ''],
    ['POST', '/actividad'],
    ['POST', '/cierre'],
  ])('caso 262: %s %s con un identificador mal escrito, 400', async (metodo, resto) => {
    const r = await pedir(metodo, `${PRACTICAS}/valor-raro${resto}`);

    expect(r.statusCode).toBe(400);
    expect(r.json().errores).toEqual([falta('id', SIN_PRACTICA)]);
    expect(consultas).toEqual([]);
  });

  it('caso 293: el contrato describe las cuatro operaciones y los motivos', async () => {
    const { paths, components } = (await app.inject({ method: 'GET', url: '/docs-json' })).json();
    const { schemas } = components;
    const abrir = paths[PRACTICAS].post;
    const ver = paths[`${PRACTICAS}/{id}`].get;
    const avisar = paths[`${PRACTICAS}/{id}/actividad`].post;
    const cerrar = paths[`${PRACTICAS}/{id}/cierre`].post;
    const todas = [abrir, ver, avisar, cerrar];

    for (const { summary, security } of todas) {
      expect(summary).toBeTruthy();
      expect(security).toEqual([{ cookie: [] }]);
    }
    expect(todas.map(({ responses }) => Object.keys(responses).sort())).toEqual([
      ['200', '201', '400', '401', '403', '404', '409'],
      ['200', '400', '401', '403', '404'],
      ['204', '400', '401', '403', '404', '409'],
      ['204', '400', '401', '403', '404'],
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
    const conflicto = abrir.responses['409'].content['application/problem+json'].schema;
    expect(conflicto.properties.motivo.enum).toEqual(['ELEGIR_GRUPO', 'PRACTICA_ABIERTA']);
    expect(conflicto.required).not.toContain('motivo');
  });
});
