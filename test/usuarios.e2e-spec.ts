import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { vi } from 'vitest';
import type { NombreRol } from '../src/comun/roles.js';
import { AUTORIZACION_DATOS } from '../src/identidad/autorizacion-datos.js';
import { CorreoService } from '../src/identidad/correo.service.js';
import { SesionesService } from '../src/identidad/sesiones.service.js';
import { crearApp } from './soporte/crear-app.js';

// Sin base real: la sesión se simula y ninguna prueba llega a crear una cuenta. La creación, los
// permisos con sesiones reales y las carreras se prueban en `test/bd/usuarios.bd-spec.ts`.
const USUARIOS = '/v1/usuarios';
const { version } = AUTORIZACION_DATOS;
const DATOS = {
  nombre: 'Persona Ficticia',
  correo: 'persona@ejemplo.test',
  rol: 'TUTOR',
  autorizacion: { confirmada: true, version },
};
const SIN_SERVICIO =
  'Por ahora no se pueden crear cuentas, porque el envío de correos no está disponible. No se creó ' +
  'la cuenta.';
const FICTICIA =
  'Todavía no se pueden crear cuentas: falta el texto definitivo de la autorización de datos. No se ' +
  'creó la cuenta.';
const noDisponible = (detail: string) => ({
  type: 'about:blank',
  title: 'Servicio no disponible',
  status: 503,
  detail,
  instance: USUARIOS,
});

describe('Creación de cuentas (RF-56, RF-29, RNF-06)', () => {
  let app: NestFastifyApplication;
  const registro: string[] = [];
  const consultas: string[] = [];

  beforeAll(async () => {
    app = await crearApp({ registro, consultas });
  });
  afterAll(() => app?.close());
  beforeEach(() => {
    registro.length = consultas.length = 0;
    entrarComo('ADMINISTRADOR');
  });
  afterEach(() => {
    vi.restoreAllMocks();
    // Caso 143.
    for (const dato of ['Persona Ficticia', '@ejemplo.test'])
      expect(registro.join('\n')).not.toContain(dato);
  });

  function entrarComo(rol: NombreRol, en = app) {
    const sesiones = en.get(SesionesService, { strict: false });
    const ahora = new Date();
    vi.spyOn(sesiones, 'registrarActividad').mockResolvedValue(ahora);
    vi.spyOn(sesiones, 'buscar').mockResolvedValue({
      id: randomUUID(),
      usuario: { id: randomUUID(), nombre: 'Ana' },
      roles: [rol],
      ultimaActividadEn: ahora,
      venceEn: ahora,
    });
  }
  const crear = (payload: unknown = DATOS, en = app, headers: Record<string, string> = {}) =>
    en.inject({
      method: 'POST',
      url: USUARIOS,
      payload: payload as object,
      headers: { cookie: '__Host-sesion_acceso=token-ficticio', ...headers },
    });

  const falta = (campo: string, mensaje: string) => ({ campo, mensaje });
  const SIN_NOMBRE = falta('nombre', 'Escriba el nombre de la persona.');
  const SIN_CORREO = falta('correo', 'Escriba el correo de la persona.');
  const SIN_ROL = falta('rol', 'Elija un rol: tutor o administrador.');
  const confirme = (campo: string) =>
    falta(campo, 'Confirme que la persona autorizó el tratamiento de sus datos.');
  const CAMBIO = falta(
    'autorizacion.version',
    'El texto de la autorización cambió. Revíselo con la persona y vuelva a intentarlo.',
  );
  const deMas = (campo: string) =>
    falta(campo, 'Se envió un dato que no se esperaba. Revise los datos e intente de nuevo.');

  it.each<[string, unknown, object[]]>([
    ['falta la autorización', { ...DATOS, autorizacion: undefined }, [confirme('autorizacion')]],
    [
      'la autorización no es un objeto',
      { ...DATOS, autorizacion: true },
      [confirme('autorizacion')],
    ],
    [
      'la autorización no está confirmada',
      { ...DATOS, autorizacion: { confirmada: false, version } },
      [confirme('autorizacion.confirmada')],
    ],
    [
      'no dice si está confirmada',
      { ...DATOS, autorizacion: { version } },
      [confirme('autorizacion.confirmada')],
    ],
    [
      'la versión no es la vigente',
      { ...DATOS, autorizacion: { confirmada: true, version: 'valor-raro' } },
      [CAMBIO],
    ],
    ['falta la versión', { ...DATOS, autorizacion: { confirmada: true } }, [CAMBIO]],
    [
      'la autorización trae un campo de más',
      { ...DATOS, autorizacion: { ...DATOS.autorizacion, 'valor-raro': 'valor-raro' } },
      [deMas('autorizacion')],
    ],
  ])('caso 135: si %s, dice qué corregir y no crea nada', async (_caso, payload, errores) => {
    await rechaza(payload, errores);
  });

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
    [
      'el correo está incompleto',
      { ...DATOS, correo: 'valor-raro@' },
      [falta('correo', 'Escriba el correo completo, como nombre@ejemplo.com.')],
    ],
    ['falta el correo', { ...DATOS, correo: undefined }, [SIN_CORREO]],
    ['el correo está vacío', { ...DATOS, correo: '' }, [SIN_CORREO]],
    ['el correo solo tiene espacios', { ...DATOS, correo: '   ' }, [SIN_CORREO]],
    ['el correo no es un texto', { ...DATOS, correo: ['valor-raro'] }, [SIN_CORREO]],
    ['falta el rol', { ...DATOS, rol: undefined }, [SIN_ROL]],
    ['el rol es desconocido', { ...DATOS, rol: 'valor-raro' }, [SIN_ROL]],
    ['el rol es de estudiante', { ...DATOS, rol: 'ESTUDIANTE' }, [SIN_ROL]],
    ['hay un campo de más', { ...DATOS, 'valor-raro': 'valor-raro' }, [deMas('cuerpo')]],
    ['trae una contraseña', { ...DATOS, contrasena: 'valor-raro' }, [deMas('cuerpo')]],
    ['está vacío', {}, [SIN_NOMBRE, SIN_CORREO, SIN_ROL, confirme('autorizacion')]],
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
  ])('caso 138: si %s, dice qué corregir sin repetirlo', async (_caso, payload, errores) => {
    await rechaza(payload, errores);
  });

  async function rechaza(payload: unknown, errores: object[]) {
    const r = await crear(payload);

    expect(r.statusCode).toBe(400);
    expect(r.json()).toEqual({
      type: 'about:blank',
      title: 'Solicitud inválida',
      status: 400,
      instance: USUARIOS,
      errores,
    });
    expect(r.body).not.toContain('valor-raro');
    expect(consultas).toEqual([]);
  }

  it.each<[NombreRol]>([['TUTOR'], ['ESTUDIANTE']])(
    'caso 139: con sesión de %s responde 403, también con datos inválidos',
    async (rol) => {
      entrarComo(rol);

      for (const payload of [DATOS, {}]) {
        const r = await crear(payload);
        expect(r.statusCode).toBe(403);
        expect(r.json().detail).toContain('Su sesión no permite esta acción.');
      }
      expect(consultas).toEqual([]);
    },
  );

  it('una petición de otro origen recibe 403 y no crea nada', async () => {
    const r = await crear(DATOS, app, {
      origin: 'http://ajeno.test',
      'sec-fetch-site': 'cross-site',
    });

    expect(r.statusCode).toBe(403);
    expect(r.json().detail).toContain('sitio no autorizado');
    expect(consultas).toEqual([]);
  });

  describe('caso 141: en producción', () => {
    let produccion: NestFastifyApplication;
    beforeAll(async () => {
      vi.stubEnv('NODE_ENV', 'production');
      produccion = await crearApp({ registro, consultas });
      vi.unstubAllEnvs();
    });
    afterAll(() => produccion?.close());
    beforeEach(() => entrarComo('ADMINISTRADOR', produccion));

    it('sin servicio de correo responde 503 y no crea nada', async () => {
      const terminal = vi.spyOn(console, 'log');

      const r = await crear(DATOS, produccion);

      expect(r.statusCode).toBe(503);
      expect(r.json()).toEqual(noDisponible(SIN_SERVICIO));
      expect(consultas).toEqual([]);
      expect(terminal).not.toHaveBeenCalled();
    });

    it('con correo, pero con el texto ficticio, responde 503 y no crea nada', async () => {
      const correos = produccion.get(CorreoService, { strict: false });
      Object.assign(correos, { disponible: true });
      try {
        const r = await crear(DATOS, produccion);
        expect(r.statusCode).toBe(503);
        expect(r.json()).toEqual(noDisponible(FICTICIA));
        expect(consultas).toEqual([]);

        // Con el definitivo, ya intenta crearla: la base simulada no puede.
        AUTORIZACION_DATOS.esFicticia = false;
        expect((await crear(DATOS, produccion)).statusCode).toBe(500);
      } finally {
        AUTORIZACION_DATOS.esFicticia = true;
        Object.assign(correos, { disponible: false });
      }
    });

    it('el acceso va antes: con otro rol responde 403, y sin sesión, 401', async () => {
      entrarComo('TUTOR', produccion);
      expect((await crear(DATOS, produccion)).statusCode).toBe(403);

      vi.restoreAllMocks();
      expect((await crear(DATOS, produccion)).statusCode).toBe(401);
    });
  });

  it('caso 143: el contrato describe la operación', async () => {
    const { paths, components } = (await app.inject({ method: 'GET', url: '/docs-json' })).json();
    const { post } = paths[USUARIOS];
    const { DatosDeCuenta, CuentaCreada } = components.schemas;

    expect(post.summary).toBeTruthy();
    expect(post.security).toEqual([{ cookie: [] }]);
    expect(Object.keys(post.responses).sort()).toEqual(['201', '400', '401', '403', '409', '503']);
    expect(post.requestBody).toMatchObject({
      required: true,
      content: { 'application/json': { schema: { $ref: '#/components/schemas/DatosDeCuenta' } } },
    });
    expect(post.responses['201'].content['application/json'].schema).toEqual({
      $ref: '#/components/schemas/CuentaCreada',
    });
    expect(DatosDeCuenta).toMatchObject({
      type: 'object',
      required: ['nombre', 'correo', 'rol', 'autorizacion'],
      additionalProperties: false,
      properties: {
        nombre: { type: 'string' },
        rol: { type: 'string', enum: ['TUTOR', 'ADMINISTRADOR'] },
        autorizacion: {
          type: 'object',
          required: ['confirmada', 'version'],
          additionalProperties: false,
        },
      },
    });
    expect(Object.keys(CuentaCreada.properties)).toEqual(['id', 'nombre', 'correo', 'rol']);
    // El contrato no cambia cada vez que cambia el texto de la autorización.
    expect(JSON.stringify(DatosDeCuenta.properties.autorizacion.properties)).not.toContain(version);
  });
});
