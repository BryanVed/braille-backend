import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { vi } from 'vitest';
import type { NombreRol } from '../src/comun/roles.js';
import { AUTORIZACION_ACUDIENTE, AUTORIZACION_DATOS } from '../src/identidad/autorizacion-datos.js';
import { IdentidadService } from '../src/identidad/identidad.service.js';
import { SesionesService } from '../src/identidad/sesiones.service.js';
import { crearApp } from './soporte/crear-app.js';

// Sin base real: la sesión se simula y ninguna prueba llega a crear una cuenta. La creación, la lista y
// las carreras se prueban en `test/bd/estudiantes.bd-spec.ts`.
const ESTUDIANTES = '/v1/estudiantes';
const { version } = AUTORIZACION_DATOS;
const DATOS = {
  nombre: 'Persona Ficticia',
  edad: 47,
  autorizacion: { confirmada: true, version },
};

describe('Cuentas de estudiantes (RF-27, RF-29, RNF-05, RNF-06)', () => {
  let app: NestFastifyApplication;
  const registro: string[] = [];
  const consultas: string[] = [];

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
    // Caso 165.
    expect(registro.join('\n')).not.toContain(DATOS.nombre);
    expect(registro.join('\n')).not.toMatch(/edad\w*\W+47/i);
  });

  function entrarComo(roles: NombreRol[], en = app) {
    const sesiones = en.get(SesionesService, { strict: false });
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
  const crear = (payload: unknown = DATOS, en = app, headers: Record<string, string> = {}) =>
    en.inject({
      method: 'POST',
      url: ESTUDIANTES,
      payload: payload as object,
      headers: { cookie: '__Host-sesion_acceso=token-ficticio', ...headers },
    });

  const falta = (campo: string, mensaje: string) => ({ campo, mensaje });
  const SIN_NOMBRE = falta('nombre', 'Escriba el nombre o el seudónimo del estudiante.');
  const SIN_EDAD = falta('edad', 'Escriba la edad en años, con números. Debe ser de 18 a 120.');
  const SIN_TUTOR = falta(
    'tutorId',
    'Esa persona no puede ser tutora de este estudiante. Elija a otra de la lista.',
  );
  const MENOR = falta(
    'edad',
    'Para menores de 18 años, haga primero el registro previo. No se guardó ningún dato.',
  );
  const confirme = (campo: string) =>
    falta(campo, 'Confirme que la persona autorizó el tratamiento de sus datos.');
  const CAMBIO = falta(
    'autorizacion.version',
    'El texto de la autorización cambió. Revíselo con la persona y vuelva a intentarlo.',
  );
  const deMas = (campo: string) =>
    falta(campo, 'Se envió un dato que no se esperaba. Revise los datos e intente de nuevo.');

  async function rechaza(payload: unknown, errores: object[], repetidos = ['valor-raro']) {
    const r = await crear(payload);

    expect(r.statusCode).toBe(400);
    expect(r.json()).toEqual({
      type: 'about:blank',
      title: 'Solicitud inválida',
      status: 400,
      instance: ESTUDIANTES,
      errores,
    });
    for (const valor of repetidos) expect(r.body).not.toContain(valor);
    expect(consultas).toEqual([]);
    expect(registro).toEqual([]);
  }

  it.each<[string, unknown, object[]]>([
    ['falta la autorización', { ...DATOS, autorizacion: undefined }, [confirme('autorizacion')]],
    [
      'la autorización no está confirmada',
      { ...DATOS, autorizacion: { confirmada: false, version } },
      [confirme('autorizacion.confirmada')],
    ],
    ['falta la versión', { ...DATOS, autorizacion: { confirmada: true } }, [CAMBIO]],
    [
      'la versión no es la vigente',
      { ...DATOS, autorizacion: { confirmada: true, version: 'valor-raro' } },
      [CAMBIO],
    ],
    [
      'la versión es la del texto del acudiente',
      { ...DATOS, autorizacion: { confirmada: true, version: AUTORIZACION_ACUDIENTE.version } },
      [CAMBIO],
    ],
    [
      'la autorización trae un campo de más',
      { ...DATOS, autorizacion: { ...DATOS.autorizacion, 'valor-raro': 'valor-raro' } },
      [deMas('autorizacion')],
    ],
  ])('caso 148: si %s, dice qué corregir y no crea nada', async (_caso, payload, errores) => {
    await rechaza(payload, errores);
  });

  it.each([17, 1, 0])(
    'caso 149: con %i años pide el registro previo, sin guardar ni repetir los datos',
    async (edad) => {
      await rechaza({ ...DATOS, edad }, [MENOR], [DATOS.nombre, `"edad":${edad}`]);
    },
  );

  it.each<[string, unknown, object[]]>([
    ['falta el nombre', { ...DATOS, nombre: undefined }, [SIN_NOMBRE]],
    ['el nombre está vacío', { ...DATOS, nombre: '' }, [SIN_NOMBRE]],
    ['el nombre solo tiene espacios', { ...DATOS, nombre: '   ' }, [SIN_NOMBRE]],
    ['el nombre no es un texto', { ...DATOS, nombre: ['valor-raro'] }, [SIN_NOMBRE]],
    [
      'el nombre tiene 101 caracteres',
      { ...DATOS, nombre: `valor-raro${'ñ'.repeat(91)}` },
      [falta('nombre', 'Use 100 caracteres como máximo.')],
    ],
    [
      'el nombre trae un carácter de control',
      { ...DATOS, nombre: 'valor-raro\u0000' },
      [falta('nombre', 'Quite las tabulaciones y los saltos de línea.')],
    ],
    ['falta la edad', { ...DATOS, edad: undefined }, [SIN_EDAD]],
    ['la edad es un texto', { ...DATOS, edad: '47' }, [SIN_EDAD]],
    ['la edad tiene decimales', { ...DATOS, edad: 47.5 }, [SIN_EDAD]],
    ['la edad de un menor tiene decimales', { ...DATOS, edad: 17.5 }, [SIN_EDAD]],
    ['la edad es negativa', { ...DATOS, edad: -47 }, [SIN_EDAD]],
    ['la edad es 121', { ...DATOS, edad: 121 }, [SIN_EDAD]],
    ['trae el correo', { ...DATOS, correo: 'valor-raro@ejemplo.test' }, [deMas('cuerpo')]],
    ['trae el documento', { ...DATOS, documento: 'valor-raro' }, [deMas('cuerpo')]],
    ['trae las preferencias', { ...DATOS, preferencias: {} }, [deMas('cuerpo')]],
    ['el tutor no es un identificador', { ...DATOS, tutorId: 'valor-raro' }, [SIN_TUTOR]],
    ['el tutor es nulo', { ...DATOS, tutorId: null }, [SIN_TUTOR]],
    ['está vacío', {}, [SIN_NOMBRE, SIN_EDAD, confirme('autorizacion')]],
    [
      'el cuerpo es una lista',
      ['valor-raro'],
      [
        falta(
          'cuerpo',
          'Faltan los datos o no tienen el formato esperado. Revíselos e intente de nuevo.',
        ),
      ],
    ],
  ])('caso 150: si %s, dice qué corregir sin repetirlo', async (_caso, payload, errores) => {
    await rechaza(payload, errores);
  });

  describe('caso 154: quién puede usarlas', () => {
    it('sin sesión responde 401', async () => {
      vi.restoreAllMocks();

      for (const method of ['GET', 'POST'] as const) {
        const r = await app.inject({ method, url: ESTUDIANTES });
        expect(r.statusCode).toBe(401);
      }
      expect(consultas).toEqual([]);
    });

    it('con sesión de estudiante responde 403, también con datos inválidos', async () => {
      entrarComo(['ESTUDIANTE']);

      const respuestas = [
        await crear(),
        await crear({}),
        await app.inject({
          method: 'GET',
          url: ESTUDIANTES,
          headers: { cookie: '__Host-sesion_acceso=token-ficticio' },
        }),
      ];

      expect(respuestas.map((r) => r.statusCode)).toEqual([403, 403, 403]);
      expect(consultas).toEqual([]);
    });

    it('desde otro origen responde 403 y no crea nada', async () => {
      const r = await crear(DATOS, app, {
        origin: 'http://ajeno.test',
        'sec-fetch-site': 'cross-site',
      });

      expect(r.statusCode).toBe(403);
      expect(r.json().detail).toContain('sitio no autorizado');
      expect(consultas).toEqual([]);
    });
  });

  it('caso 153: en producción, con el texto ficticio, responde 503 y no crea nada', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const produccion = await crearApp({ registro, consultas });
    vi.unstubAllEnvs();
    const crearla = vi.spyOn(
      produccion.get(IdentidadService, { strict: false }),
      'crearEstudiante',
    );
    try {
      for (const rol of ['TUTOR', 'ADMINISTRADOR'] as const) {
        entrarComo([rol], produccion);
        consultas.length = 0;

        const r = await crear(DATOS, produccion);

        expect(r.statusCode).toBe(503);
        expect(r.json()).toEqual({
          type: 'about:blank',
          title: 'Servicio no disponible',
          status: 503,
          detail:
            'Todavía no se pueden crear cuentas: falta el texto definitivo de la autorización de ' +
            'datos. No se creó la cuenta.',
          instance: ESTUDIANTES,
        });
        expect(consultas).toEqual([]);
        expect(crearla).not.toHaveBeenCalled();
      }

      // Con el definitivo, ya intenta crearla: la base simulada no puede.
      AUTORIZACION_DATOS.esFicticia = false;
      expect((await crear(DATOS, produccion)).statusCode).toBe(500);
      expect(crearla).toHaveBeenCalledTimes(1);
    } finally {
      AUTORIZACION_DATOS.esFicticia = true;
      await produccion.close();
    }
  });

  it('caso 165: el contrato describe las dos operaciones', async () => {
    const { paths, components } = (await app.inject({ method: 'GET', url: '/docs-json' })).json();
    const { post, get } = paths[ESTUDIANTES];
    const { DatosDeEstudiante, EstudianteCreado, EstudianteDeLaLista } = components.schemas;

    for (const operacion of [post, get]) {
      expect(operacion.summary).toBeTruthy();
      expect(operacion.security).toEqual([{ cookie: [] }]);
    }
    expect(Object.keys(post.responses).sort()).toEqual(['201', '400', '401', '403', '409', '503']);
    expect(Object.keys(get.responses).sort()).toEqual(['200', '401', '403']);
    expect(post.requestBody).toMatchObject({
      required: true,
      content: {
        'application/json': { schema: { $ref: '#/components/schemas/DatosDeEstudiante' } },
      },
    });
    expect(DatosDeEstudiante).toMatchObject({
      type: 'object',
      required: ['nombre', 'edad', 'autorizacion'],
      additionalProperties: false,
      properties: {
        nombre: { type: 'string' },
        edad: { type: 'integer', minimum: 18, maximum: 120 },
        autorizacion: { type: 'object', required: ['confirmada', 'version'] },
      },
    });
    expect(Object.keys(DatosDeEstudiante.properties)).toEqual([
      'nombre',
      'edad',
      'autorizacion',
      'tutorId',
    ]);
    expect(post.responses['201'].content['application/json'].schema).toEqual({
      $ref: '#/components/schemas/EstudianteCreado',
    });
    expect(Object.keys(EstudianteCreado.properties)).toEqual(['id', 'nombre', 'codigo']);
    // Describe cómo es el código, sin mostrar uno.
    expect(EstudianteCreado.properties.codigo).toMatchObject({
      type: 'string',
      pattern: '^[0-9]{6}$',
    });
    expect(EstudianteCreado.properties.codigo).not.toHaveProperty('example');
    expect(get.responses['200'].content['application/json'].schema).toEqual({
      type: 'array',
      items: { $ref: '#/components/schemas/EstudianteDeLaLista' },
    });
    expect(Object.keys(EstudianteDeLaLista.properties)).toEqual([
      'id',
      'nombre',
      'estado',
      'esMenorDeEdad',
      'tieneAutorizacion',
      'esCuentaDePrueba',
      'tieneVinculo',
      'tutores',
      'grupos',
    ]);
    expect(EstudianteDeLaLista.required).toEqual([
      'id',
      'nombre',
      'estado',
      'esMenorDeEdad',
      'grupos',
    ]);
    const { GrupoDeEstudiante } = components.schemas;
    expect(Object.keys(GrupoDeEstudiante.properties)).toEqual(['id', 'nombre', 'tutor']);
    expect(GrupoDeEstudiante.required).toEqual(['id', 'nombre']);
  });
});
