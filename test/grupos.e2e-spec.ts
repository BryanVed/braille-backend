import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { vi } from 'vitest';
import type { NombreRol } from '../src/comun/roles.js';
import { SesionesService } from '../src/identidad/sesiones.service.js';
import { crearApp } from './soporte/crear-app.js';

// Sin base real: la sesión se simula y ninguna prueba llega a cambiar datos. El nombre repetido, los grupos
// ajenos y las carreras se prueban en `test/bd/grupos.bd-spec.ts`.
const GRUPOS = '/v1/grupos';
const NOMBRE = 'Grupo Ficticio';
const NO_ENCONTRADO = 'No encontramos ese grupo. Vuelva a la lista de grupos y elíjalo otra vez.';

describe('Grupos de un tutor (RF-31, RF-29, RNF-06)', () => {
  let app: NestFastifyApplication;
  const registro: string[] = [];
  const consultas: string[] = [];
  const grupo = randomUUID();

  beforeAll(async () => {
    app = await crearApp({ registro, consultas });
  });
  afterAll(() => app?.close());
  beforeEach(() => {
    registro.length = consultas.length = 0;
    entrarComo(['TUTOR']);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    expect(registro.join('\n')).not.toContain(NOMBRE);
  });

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
    ['crear un grupo', 'POST', GRUPOS, { nombre: NOMBRE }],
    ['ver los grupos', 'GET', GRUPOS],
    ['cambiar el nombre', 'PATCH', `${GRUPOS}/${grupo}`, { nombre: NOMBRE }],
  ];
  const CAMBIOS = OPERACIONES.filter(([, metodo]) => metodo !== 'GET');

  it.each(OPERACIONES)(
    'caso 203: %s exige la sesión de un tutor',
    async (_c, metodo, url, datos) => {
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

  it.each(CAMBIOS)(
    'caso 203: %s desde otro origen responde 403',
    async (_c, metodo, url, datos) => {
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
  const SIN_NOMBRE = falta('nombre', 'Escriba el nombre del grupo.');
  const INVALIDOS: [string, object | undefined, object[]][] = [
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
    ['falta el nombre', {}, [SIN_NOMBRE]],
    ['el nombre no es un texto', { nombre: 7 }, [SIN_NOMBRE]],
    ['el nombre solo tiene espacios', { nombre: ' \u00A0 ' }, [SIN_NOMBRE]],
    [
      'el nombre tiene 101 caracteres',
      { nombre: `valor-raro${'ñ'.repeat(91)}` },
      [falta('nombre', 'Use 100 caracteres como máximo.')],
    ],
    ...['\t', '\n', '\u0000'].map((caracter): [string, object, object[]] => [
      `el nombre trae ${JSON.stringify(caracter)}`,
      { nombre: `valor-raro${caracter}B` },
      [falta('nombre', 'Quite las tabulaciones y los saltos de línea.')],
    ]),
    ...['metodologiaId', 'tutorId', 'estudiantes', 'valor-raro'].map(
      (campo): [string, object, object[]] => [
        `sobra «${campo}»`,
        { nombre: NOMBRE, [campo]: 'valor-raro' },
        [DE_MAS],
      ],
    ),
  ];
  it.each(INVALIDOS)(
    'casos 193 y 195: si %s, crear y renombrar dicen qué corregir sin repetirlo',
    async (_caso, datos, errores) => {
      for (const [, metodo, url] of CAMBIOS) {
        const r = await pedir(metodo, url, datos);

        expect(r.statusCode).toBe(400);
        expect(r.json().errores).toEqual(errores);
        expect(r.body).not.toContain('valor-raro');
      }
      expect(consultas).toEqual([]);
    },
  );

  it('caso 202: con un identificador mal escrito, 400 con el texto del 404', async () => {
    const r = await pedir('PATCH', `${GRUPOS}/valor-raro`, { nombre: NOMBRE });

    expect(r.statusCode).toBe(400);
    expect(r.json().errores).toEqual([falta('id', NO_ENCONTRADO)]);
    expect(consultas).toEqual([]);
  });

  it('caso 205: el contrato describe las tres operaciones', async () => {
    const { paths, components } = (await app.inject({ method: 'GET', url: '/docs-json' })).json();
    const { schemas } = components;
    const crear = paths[GRUPOS].post;
    const listar = paths[GRUPOS].get;
    const renombrar = paths[`${GRUPOS}/{id}`].patch;

    for (const { summary, security } of [crear, listar, renombrar]) {
      expect(summary).toBeTruthy();
      expect(security).toEqual([{ cookie: [] }]);
    }
    expect(
      [crear, listar, renombrar].map(({ responses }) => Object.keys(responses).sort()),
    ).toEqual([
      ['201', '400', '401', '403', '409'],
      ['200', '401', '403'],
      ['204', '400', '401', '403', '404', '409'],
    ]);
    const GRUPO = { $ref: '#/components/schemas/GrupoDeTutor' };
    expect(crear.responses['201'].content['application/json'].schema).toEqual(GRUPO);
    expect(listar.responses['200'].content['application/json'].schema).toEqual({
      type: 'array',
      items: GRUPO,
    });
    expect(Object.keys(schemas.GrupoDeTutor.properties)).toEqual(['id', 'nombre']);
    for (const { requestBody } of [crear, renombrar])
      expect(requestBody.content['application/json'].schema).toEqual({
        $ref: '#/components/schemas/DatosDeGrupo',
      });
    expect(schemas.DatosDeGrupo).toMatchObject({
      required: ['nombre'],
      additionalProperties: false,
    });
    expect(Object.keys(schemas.DatosDeGrupo.properties)).toEqual(['nombre']);
  });
});
