import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { vi } from 'vitest';
import type { NombreRol } from '../src/comun/roles.js';
import { GruposService } from '../src/grupos/grupos.service.js';
import { AUTORIZACION_ACUDIENTE, AUTORIZACION_DATOS } from '../src/identidad/autorizacion-datos.js';
import { SesionesService } from '../src/identidad/sesiones.service.js';
import { crearApp } from './soporte/crear-app.js';

// Sin base real: la sesión se simula y ninguna prueba llega a cambiar datos. Lo que se guarda, las
// carreras y los fallos a medias se prueban en `test/bd/estudiantes-menores.bd-spec.ts`.
const ESTUDIANTES = '/v1/estudiantes';
const PREVIOS = `${ESTUDIANTES}/registros-previos`;
const { version } = AUTORIZACION_ACUDIENTE;
const FIRMA = { confirmada: true, version, fechaFirma: '2026-03-02' };
const DATOS = { nombre: 'Persona Ficticia', edad: 13 };

describe('Estudiantes menores de edad (RF-27, RF-51, RF-29, RNF-05)', () => {
  let app: NestFastifyApplication;
  const registro: string[] = [];
  const consultas: string[] = [];
  const estudiante = randomUUID();
  const AUTORIZACION = `${ESTUDIANTES}/${estudiante}/autorizacion-acudiente`;
  const ACTIVACION = `${ESTUDIANTES}/${estudiante}/activacion`;

  beforeAll(async () => {
    app = await crearApp({ registro, consultas });
  });
  afterAll(() => app?.close());
  beforeEach(() => {
    registro.length = consultas.length = 0;
    entrarComo(['ADMINISTRADOR']);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    // Casos 183 y 186: datos de un menor y de su acudiente.
    for (const dato of [DATOS.nombre, 'valor-raro'])
      expect(registro.join('\n')).not.toContain(dato);
    expect(registro.join('\n')).not.toMatch(/edad\w*\W+13/i);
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
  const pedir = (url: string, payload?: object, headers: Record<string, string> = {}, en = app) =>
    en.inject({
      method: 'POST',
      url,
      payload,
      headers: { cookie: '__Host-sesion_acceso=token-ficticio', ...headers },
    });

  const falta = (campo: string, mensaje: string) => ({ campo, mensaje });
  const deMas = (campo = 'cuerpo') =>
    falta(campo, 'Se envió un dato que no se esperaba. Revise los datos e intente de nuevo.');

  async function rechaza(url: string, payload: object | undefined, errores: object[]) {
    const r = await pedir(url, payload);

    expect(r.statusCode).toBe(400);
    expect(r.json()).toEqual({
      type: 'about:blank',
      title: 'Solicitud inválida',
      status: 400,
      instance: url,
      errores,
    });
    for (const dato of [DATOS.nombre, 'valor-raro', '"edad":'])
      expect(JSON.stringify(r.json().errores)).not.toContain(dato);
    expect(consultas).toEqual([]);
    expect(registro).toEqual([]);
  }

  const OPERACIONES: [string, string, object][] = [
    ['hacer el registro previo', PREVIOS, {}],
    ['registrar la autorización', AUTORIZACION, FIRMA],
    ['activar la cuenta', ACTIVACION, DATOS],
  ];

  it.each(OPERACIONES)(
    '%s exige una sesión que lo permita y este sitio',
    async (_c, url, datos) => {
      vi.restoreAllMocks();
      const sinSesion = await app.inject({ method: 'POST', url, payload: datos });
      consultas.length = 0;
      entrarComo(['ESTUDIANTE']);
      const deEstudiante = await pedir(url, datos);
      entrarComo(['ADMINISTRADOR']);
      const deOtroSitio = await pedir(url, datos, {
        origin: 'http://ajeno.test',
        'sec-fetch-site': 'cross-site',
      });

      expect([sinSesion, deEstudiante, deOtroSitio].map((r) => r.statusCode)).toEqual([
        401, 403, 403,
      ]);
      expect(consultas).toEqual([]);
    },
  );

  describe('el registro previo', () => {
    it.each<[string, object, object[]]>([
      ['el nombre', { nombre: DATOS.nombre }, [deMas()]],
      ['la edad', { edad: 13 }, [deMas()]],
      ['un seudónimo', { seudonimo: 'valor-raro' }, [deMas()]],
      ['el documento', { documento: 'valor-raro' }, [deMas()]],
      ['un campo con un nombre propio', { 'valor-raro': 1 }, [deMas()]],
      [
        'un tutor que no es un identificador',
        { tutorId: 'valor-raro' },
        [
          falta(
            'tutorId',
            'Esa persona no puede ser tutora de este estudiante. Elija a otra de la lista.',
          ),
        ],
      ],
    ])('caso 183: si trae %s, responde 400 sin repetirlo', async (_caso, datos, errores) => {
      await rechaza(PREVIOS, datos, errores);
    });

    it('caso 182: un tutor no elige el tutor', async () => {
      entrarComo(['TUTOR']);

      const r = await pedir(PREVIOS, { tutorId: randomUUID() });

      expect(r.statusCode).toBe(403);
      expect(r.json().detail).toBe('Solo un administrador puede asignar un tutor.');
      expect(consultas).toEqual([]);
    });
  });

  describe('la autorización del acudiente', () => {
    const SIN_CONFIRMAR =
      'Confirme que el acudiente es el representante legal del menor y que firmó la autorización.';
    const OTRA_VERSION =
      'El texto de la autorización cambió. El acudiente debe firmar la versión nueva.';
    const SIN_FECHA = falta(
      'fechaFirma',
      'Escriba la fecha en que el acudiente firmó. No puede ser posterior a hoy.',
    );
    const FECHA_ANTIGUA = falta(
      'fechaFirma',
      'Revise la fecha en que el acudiente firmó. Debe estar entre el 1 de enero de 2026 y hoy.',
    );

    it.each<[string, object | undefined, object[]]>([
      ['no está confirmada', { ...FIRMA, confirmada: false }, [falta('confirmada', SIN_CONFIRMAR)]],
      [
        'falta confirmarla',
        { ...FIRMA, confirmada: undefined },
        [falta('confirmada', SIN_CONFIRMAR)],
      ],
      ['falta la versión', { ...FIRMA, version: undefined }, [falta('version', OTRA_VERSION)]],
      ['la versión es otra', { ...FIRMA, version: 'valor-raro' }, [falta('version', OTRA_VERSION)]],
      [
        'la versión es la del titular',
        { ...FIRMA, version: AUTORIZACION_DATOS.version },
        [falta('version', OTRA_VERSION)],
      ],
      ['falta la fecha', { ...FIRMA, fechaFirma: undefined }, [SIN_FECHA]],
      ['la fecha no es una fecha', { ...FIRMA, fechaFirma: 'valor-raro' }, [SIN_FECHA]],
      ['la fecha no existe', { ...FIRMA, fechaFirma: '2026-02-30' }, [SIN_FECHA]],
      ['la fecha trae la hora', { ...FIRMA, fechaFirma: '2026-03-02T10:00:00Z' }, [SIN_FECHA]],
      ['la fecha es del año 0', { ...FIRMA, fechaFirma: '0000-01-01' }, [FECHA_ANTIGUA]],
      ['la fecha es de 2025', { ...FIRMA, fechaFirma: '2025-12-31' }, [FECHA_ANTIGUA]],
      [
        'está vacía',
        {},
        [falta('confirmada', SIN_CONFIRMAR), falta('version', OTRA_VERSION), SIN_FECHA],
      ],
    ])('caso 187: si %s, responde 400', async (_caso, datos, errores) => {
      await rechaza(AUTORIZACION, datos, errores);
    });

    it.each(['nombre', 'documento', 'telefono', 'correo', 'observaciones', 'valor-raro'])(
      'caso 186: rechaza del acudiente el campo «%s», sin repetirlo',
      async (campo) => {
        await rechaza(AUTORIZACION, { ...FIRMA, [campo]: 'valor-raro' }, [deMas()]);
      },
    );

    it.each([
      ['2026-03-10T04:59:59Z', '2026-03-09', '2026-03-10'],
      ['2026-03-10T05:00:00Z', '2026-03-10', '2026-03-11'],
    ])('caso 187: a las %s, hoy es %s en Bogotá', async (instante, hoy, siguiente) => {
      const guardar = vi
        .spyOn(app.get(GruposService, { strict: false }), 'registrarAutorizacion')
        .mockResolvedValue();
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(instante) });

      const deHoy = await pedir(AUTORIZACION, { ...FIRMA, fechaFirma: hoy });
      await rechaza(AUTORIZACION, { ...FIRMA, fechaFirma: siguiente }, [SIN_FECHA]);

      expect(deHoy.statusCode).toBe(204);
      expect(guardar).toHaveBeenCalledTimes(1);
    });

    it('caso 187: el 1 de enero de 2026 es la primera fecha que admite', async () => {
      const guardar = vi
        .spyOn(app.get(GruposService, { strict: false }), 'registrarAutorizacion')
        .mockResolvedValue();

      const r = await pedir(AUTORIZACION, { ...FIRMA, fechaFirma: '2026-01-01' });

      expect(r.statusCode).toBe(204);
      expect(guardar).toHaveBeenCalledTimes(1);
    });

    it('caso 187: un tutor recibe 403, sin consultar la base', async () => {
      entrarComo(['TUTOR']);

      expect((await pedir(AUTORIZACION, FIRMA)).statusCode).toBe(403);
      expect(consultas).toEqual([]);
    });

    it('caso 187: en producción, con el texto ficticio, responde 503', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      const produccion = await crearApp({ registro, consultas });
      vi.unstubAllEnvs();
      try {
        entrarComo(['ADMINISTRADOR'], produccion);
        consultas.length = 0;

        const r = await pedir(AUTORIZACION, FIRMA, {}, produccion);

        expect(r.statusCode).toBe(503);
        expect(r.json().detail).toBe(
          'Todavía no se puede registrar la autorización: falta el texto definitivo. No se guardó nada.',
        );
        expect(consultas).toEqual([]);

        // El del titular no cuenta. Con el del acudiente ya lo intenta: la base simulada no puede.
        AUTORIZACION_DATOS.esFicticia = false;
        expect((await pedir(AUTORIZACION, FIRMA, {}, produccion)).statusCode).toBe(503);
        AUTORIZACION_ACUDIENTE.esFicticia = false;
        expect((await pedir(AUTORIZACION, FIRMA, {}, produccion)).statusCode).toBe(500);
      } finally {
        AUTORIZACION_DATOS.esFicticia = AUTORIZACION_ACUDIENTE.esFicticia = true;
        await produccion.close();
      }
    });
  });

  describe('la activación', () => {
    const SIN_NOMBRE = falta('nombre', 'Escriba el nombre o el seudónimo del estudiante.');
    const SIN_EDAD = falta('edad', 'Escriba la edad en años, con números. Debe ser de 1 a 17.');
    const ADULTO = falta(
      'edad',
      'Si la persona ya tiene 18 años, cree una cuenta de adulto con su propia autorización.',
    );

    it.each([18, 47, 120])(
      'caso 190: con %i años, pide crear una cuenta de adulto',
      async (edad) => {
        await rechaza(ACTIVACION, { ...DATOS, edad }, [ADULTO]);
      },
    );

    it.each<[string, object, object[]]>([
      ['falta la edad', { nombre: DATOS.nombre }, [SIN_EDAD]],
      ['la edad es un texto', { ...DATOS, edad: '13' }, [SIN_EDAD]],
      ['la edad tiene decimales', { ...DATOS, edad: 13.5 }, [SIN_EDAD]],
      ['la edad es 0', { ...DATOS, edad: 0 }, [SIN_EDAD]],
      ['la edad es negativa', { ...DATOS, edad: -13 }, [SIN_EDAD]],
      ['la edad es 121', { ...DATOS, edad: 121 }, [SIN_EDAD]],
      ['falta el nombre', { edad: 13 }, [SIN_NOMBRE]],
      ['el nombre solo tiene espacios', { ...DATOS, nombre: ' ' }, [SIN_NOMBRE]],
      [
        'el nombre tiene 101 caracteres',
        { ...DATOS, nombre: `valor-raro${'ñ'.repeat(91)}` },
        [falta('nombre', 'Use 100 caracteres como máximo.')],
      ],
      ['trae el documento', { ...DATOS, documento: 'valor-raro' }, [deMas()]],
      ['trae la autorización', { ...DATOS, autorizacion: FIRMA }, [deMas()]],
    ])('caso 189: si %s, responde 400 sin repetirlo', async (_caso, datos, errores) => {
      await rechaza(ACTIVACION, datos, errores);
    });
  });

  it.each([
    ['autorizacion-acudiente', FIRMA],
    ['activacion', DATOS],
  ])('si el estudiante no es un identificador, %s responde 400', async (operacion, datos) => {
    await rechaza(`${ESTUDIANTES}/no-es-un-id/${operacion}`, datos, [
      falta('id', 'No encontramos a ese estudiante. Vuelva a la lista y elíjalo otra vez.'),
    ]);
  });

  it('el contrato describe las tres operaciones', async () => {
    const { paths, components } = (await app.inject({ method: 'GET', url: '/docs-json' })).json();
    const { schemas } = components;
    const previo = paths[PREVIOS].post;
    const autorizar = paths[`${ESTUDIANTES}/{id}/autorizacion-acudiente`].post;
    const activar = paths[`${ESTUDIANTES}/{id}/activacion`].post;
    const operaciones = [previo, autorizar, activar];

    for (const { summary, security } of operaciones) {
      expect(summary).toBeTruthy();
      expect(security).toEqual([{ cookie: [] }]);
    }
    expect(operaciones.map(({ responses }) => Object.keys(responses).sort())).toEqual([
      ['201', '400', '401', '403', '409'],
      ['204', '400', '401', '403', '404', '409', '503'],
      ['200', '400', '401', '403', '404', '409'],
    ]);
    expect(previo.requestBody.required).toBe(false);
    const cuerpo = (de: { requestBody: { content: Record<string, { schema: object }> } }) =>
      de.requestBody.content['application/json']!.schema;
    expect(operaciones.map(cuerpo)).toEqual(
      ['DatosDeRegistroPrevio', 'AutorizacionDelAcudiente', 'DatosDeActivacion'].map((nombre) => ({
        $ref: `#/components/schemas/${nombre}`,
      })),
    );
    expect(schemas.DatosDeRegistroPrevio.additionalProperties).toBe(false);
    expect(schemas.DatosDeRegistroPrevio.required ?? []).toEqual([]);
    expect(Object.keys(schemas.DatosDeRegistroPrevio.properties)).toEqual(['tutorId']);
    expect(schemas.AutorizacionDelAcudiente).toMatchObject({
      additionalProperties: false,
      required: ['confirmada', 'version', 'fechaFirma'],
      properties: { fechaFirma: { type: 'string', format: 'date' } },
    });
    expect(Object.keys(schemas.AutorizacionDelAcudiente.properties)).toHaveLength(3);
    expect(schemas.DatosDeActivacion).toMatchObject({
      additionalProperties: false,
      required: ['nombre', 'edad'],
      properties: { edad: { type: 'integer', minimum: 1, maximum: 17 } },
    });
    expect(Object.keys(schemas.RegistroPrevioCreado.properties)).toEqual(['id', 'seudonimo']);
    expect(activar.responses['200'].content['application/json'].schema).toEqual({
      $ref: '#/components/schemas/EstudianteCreado',
    });
  });
});
