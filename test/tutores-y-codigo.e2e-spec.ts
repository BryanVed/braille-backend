import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { vi } from 'vitest';
import type { NombreRol } from '../src/comun/roles.js';
import { AUTORIZACION_DATOS } from '../src/identidad/autorizacion-datos.js';
import { SesionesService } from '../src/identidad/sesiones.service.js';
import { crearApp } from './soporte/crear-app.js';

// Sin base real: la sesión se simula y ninguna prueba llega a cambiar datos. Los vínculos, el código
// nuevo, la cuenta de prueba y las carreras se prueban en `test/bd/tutores-y-codigo.bd-spec.ts`.
const ESTUDIANTES = '/v1/estudiantes';
const TUTORES = '/v1/tutores';
const DE_PRUEBA = `${ESTUDIANTES}/cuentas-de-prueba`;
const NOMBRE = 'Persona Ficticia';
const NO_ENCONTRADO = 'No encontramos a ese estudiante. Vuelva a la lista y elíjalo otra vez.';
const NO_PUEDE_SER_TUTOR =
  'Esa persona no puede ser tutora de este estudiante. Elija a otra de la lista.';

describe('Tutores, código nuevo y cuenta de prueba (RF-27, RF-29, RNF-06)', () => {
  let app: NestFastifyApplication;
  const registro: string[] = [];
  const consultas: string[] = [];
  const quien = randomUUID();
  const estudiante = randomUUID();
  const tutor = randomUUID();

  beforeAll(async () => {
    app = await crearApp({ registro, consultas });
  });
  afterAll(() => app?.close());
  beforeEach(() => {
    registro.length = consultas.length = 0;
    entrarComo(['ADMINISTRADOR']);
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
      usuario: { id: quien, nombre: 'Ana' },
      roles,
      ultimaActividadEn: ahora,
      venceEn: ahora,
    });
  }
  type Metodo = 'GET' | 'POST' | 'DELETE';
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
    ['generar un código', 'POST', `${ESTUDIANTES}/${estudiante}/codigo`],
    ['ver los tutores', 'GET', TUTORES],
    ['asignar un tutor', 'POST', `${ESTUDIANTES}/${estudiante}/tutores`, { tutorId: tutor }],
    ['terminar un vínculo', 'DELETE', `${ESTUDIANTES}/${estudiante}/tutores/${tutor}`],
    ['crear una cuenta de prueba', 'POST', DE_PRUEBA, { nombre: NOMBRE }],
  ];

  it.each(OPERACIONES)('%s exige una sesión que lo permita', async (_caso, metodo, url, datos) => {
    vi.restoreAllMocks();
    const sinSesion = await app.inject({ method: metodo, url, payload: datos });
    consultas.length = 0;
    entrarComo(['ESTUDIANTE']);
    const deEstudiante = await pedir(metodo, url, datos);

    expect([sinSesion.statusCode, deEstudiante.statusCode]).toEqual([401, 403]);
    expect(consultas).toEqual([]);
  });

  it.each(OPERACIONES.filter(([, metodo]) => metodo !== 'GET'))(
    '%s desde otro origen responde 403',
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

  it.each<[string, Metodo, string, object?]>([
    ['asigna un tutor', 'POST', `${ESTUDIANTES}/${estudiante}/tutores`, { tutorId: tutor }],
    ['se asigna a sí mismo', 'POST', `${ESTUDIANTES}/${estudiante}/tutores`, { tutorId: quien }],
    ['crea una cuenta de prueba', 'POST', DE_PRUEBA, { nombre: NOMBRE }],
    ['pide la lista de tutores', 'GET', TUTORES],
  ])('casos 170 y 180: si un tutor %s, responde 403 sin consultar la base', async (_c, ...que) => {
    entrarComo(['TUTOR']);

    const r = await pedir(...que);

    expect(r.statusCode).toBe(403);
    expect(consultas).toEqual([]);
  });

  it.each([
    ['otra persona', tutor],
    ['sí mismo', quien],
  ])('caso 170: un tutor no crea la cuenta eligiendo como tutor a %s', async (_caso, tutorId) => {
    entrarComo(['TUTOR']);

    const r = await pedir('POST', ESTUDIANTES, {
      nombre: NOMBRE,
      edad: 47,
      autorizacion: { confirmada: true, version: AUTORIZACION_DATOS.version },
      tutorId,
    });

    expect(r.statusCode).toBe(403);
    expect(r.json().detail).toBe('Solo un administrador puede asignar un tutor.');
    expect(consultas).toEqual([]);
  });

  it('caso 172: un tutor no termina el vínculo de otro, y la base no se consulta', async () => {
    entrarComo(['TUTOR']);

    const r = await pedir('DELETE', `${ESTUDIANTES}/${estudiante}/tutores/${tutor}`);

    expect(r.statusCode).toBe(403);
    expect(r.json()).toEqual({
      type: 'about:blank',
      title: 'Sin permiso',
      status: 403,
      detail: 'Solo puede terminar su propio vínculo con el estudiante.',
      instance: `${ESTUDIANTES}/${estudiante}/tutores/${tutor}`,
    });
    expect(consultas).toEqual([]);
  });

  const falta = (campo: string, mensaje: string) => ({ campo, mensaje });
  const deMas = falta(
    'cuerpo',
    'Se envió un dato que no se esperaba. Revise los datos e intente de nuevo.',
  );
  const SIN_NOMBRE = falta('nombre', 'Escriba un nombre ficticio para la cuenta de prueba.');

  it.each<[string, Metodo, string, object | undefined, object[]]>([
    [
      'el estudiante no es un identificador, al generar el código',
      'POST',
      `${ESTUDIANTES}/valor-raro/codigo`,
      undefined,
      [falta('id', NO_ENCONTRADO)],
    ],
    [
      'el estudiante no es un identificador, al asignar',
      'POST',
      `${ESTUDIANTES}/valor-raro/tutores`,
      { tutorId: tutor },
      [falta('id', NO_ENCONTRADO)],
    ],
    [
      'el tutor no es un identificador, al terminar el vínculo',
      'DELETE',
      `${ESTUDIANTES}/${estudiante}/tutores/valor-raro`,
      undefined,
      [falta('tutorId', 'Revise este dato.')],
    ],
    [
      'falta el tutor',
      'POST',
      `${ESTUDIANTES}/${estudiante}/tutores`,
      {},
      [falta('tutorId', NO_PUEDE_SER_TUTOR)],
    ],
    [
      'el tutor no es un identificador, al asignar',
      'POST',
      `${ESTUDIANTES}/${estudiante}/tutores`,
      { tutorId: 'valor-raro' },
      [falta('tutorId', NO_PUEDE_SER_TUTOR)],
    ],
    [
      'sobra un dato, al asignar',
      'POST',
      `${ESTUDIANTES}/${estudiante}/tutores`,
      { tutorId: tutor, 'valor-raro': 1 },
      [deMas],
    ],
    ['falta el nombre de la cuenta de prueba', 'POST', DE_PRUEBA, {}, [SIN_NOMBRE]],
    ['el nombre solo tiene espacios', 'POST', DE_PRUEBA, { nombre: '  ' }, [SIN_NOMBRE]],
    [
      'el nombre de la cuenta de prueba tiene 101 caracteres',
      'POST',
      DE_PRUEBA,
      { nombre: `valor-raro${'ñ'.repeat(91)}` },
      [falta('nombre', 'Use 100 caracteres como máximo.')],
    ],
    [
      'la cuenta de prueba trae la edad, la autorización o un tutor',
      'POST',
      DE_PRUEBA,
      { nombre: NOMBRE, edad: 47, autorizacion: {}, tutorId: tutor },
      [deMas],
    ],
  ])('si %s, dice qué corregir sin repetirlo', async (_caso, metodo, url, datos, errores) => {
    const r = await pedir(metodo, url, datos);

    expect(r.statusCode).toBe(400);
    expect(r.json().errores).toEqual(errores);
    // La dirección sí se repite, en `instance`.
    expect(JSON.stringify(r.json().errores)).not.toContain('valor-raro');
    expect(consultas).toEqual([]);
  });

  it('el contrato describe las cinco operaciones', async () => {
    const { paths, components } = (await app.inject({ method: 'GET', url: '/docs-json' })).json();
    const { schemas } = components;
    const operacion = (metodo: string, ruta: string) => paths[`/v1/${ruta}`][metodo];
    const respuesta = (de: { responses: Record<string, { content: object }> }, estado: string) =>
      (de.responses[estado]!.content as Record<string, { schema: object }>)['application/json']!
        .schema;
    const codigo = operacion('post', 'estudiantes/{id}/codigo');
    const tutores = operacion('get', 'tutores');
    const asignar = operacion('post', 'estudiantes/{id}/tutores');
    const terminar = operacion('delete', 'estudiantes/{id}/tutores/{tutorId}');
    const dePrueba = operacion('post', 'estudiantes/cuentas-de-prueba');

    for (const { summary, security } of [codigo, tutores, asignar, terminar, dePrueba]) {
      expect(summary).toBeTruthy();
      expect(security).toEqual([{ cookie: [] }]);
    }
    const estados = [codigo, tutores, asignar, terminar, dePrueba].map(({ responses }) =>
      Object.keys(responses).sort(),
    );
    expect(estados).toEqual([
      ['200', '400', '401', '403', '404', '409'],
      ['200', '401', '403'],
      ['204', '400', '401', '403', '404', '409'],
      ['204', '400', '401', '403', '404'],
      ['201', '400', '401', '403'],
    ]);
    for (const [{ parameters }, nombres] of [
      [codigo, ['id']],
      [asignar, ['id']],
      [terminar, ['id', 'tutorId']],
    ] as const)
      expect(parameters).toEqual(
        nombres.map((name) =>
          expect.objectContaining({
            name,
            in: 'path',
            required: true,
            schema: expect.objectContaining({ type: 'string', format: 'uuid' }),
          }),
        ),
      );
    expect(respuesta(codigo, '200')).toEqual({ $ref: '#/components/schemas/CodigoDeEstudiante' });
    expect(Object.keys(schemas.CodigoDeEstudiante.properties)).toEqual(['codigo']);
    expect(schemas.CodigoDeEstudiante.properties.codigo).toMatchObject({ pattern: '^[0-9]{6}$' });
    expect(schemas.CodigoDeEstudiante.properties.codigo).not.toHaveProperty('example');
    expect(respuesta(tutores, '200')).toEqual({
      type: 'array',
      items: { $ref: '#/components/schemas/Tutor' },
    });
    expect(Object.keys(schemas.Tutor.properties)).toEqual(['id', 'nombre', 'correo']);
    expect(respuesta(dePrueba, '201')).toEqual({
      $ref: '#/components/schemas/CuentaDePruebaCreada',
    });
    expect(Object.keys(schemas.CuentaDePruebaCreada.properties)).toEqual(['id', 'nombre']);
    expect(schemas.TutorPorAsignar).toMatchObject({
      required: ['tutorId'],
      additionalProperties: false,
    });
    expect(schemas.DatosDeCuentaDePrueba).toMatchObject({
      required: ['nombre'],
      additionalProperties: false,
    });
  });
});
