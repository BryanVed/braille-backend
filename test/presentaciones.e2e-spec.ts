import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { vi } from 'vitest';
import type { NombreRol } from '../src/comun/roles.js';
import { SesionesService } from '../src/identidad/sesiones.service.js';
import { crearApp } from './soporte/crear-app.js';

// Sin base real: la sesión se simula y ninguna prueba guarda datos. Lo demás se prueba en
// `test/bd/avance.bd-spec.ts`.
const REVISE = 'Revise este dato.';
const DE_MAS = 'Se envió un dato que no se esperaba. Revise los datos e intente de nuevo.';
const MAXIMO = 2_147_483_647;

describe('Presentaciones y avance (RF-48, RF-29)', () => {
  let app: NestFastifyApplication;
  const consultas: string[] = [];
  const url = `/v1/sesiones-practica/${randomUUID()}/presentaciones`;
  const DATOS: Record<string, unknown> = {
    moduloId: randomUUID(),
    signo: 'punto-3',
    desdeInicioMs: 5000,
  };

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
  const enviar = (payload?: object, a = url) =>
    app.inject({
      method: 'POST',
      url: a,
      payload,
      headers: { cookie: '__Host-sesion_acceso=token-ficticio' },
    });

  it('caso 386: exige la sesión de un tutor o de un administrador', async () => {
    vi.restoreAllMocks();
    const sinSesion = await app.inject({ method: 'POST', url, payload: DATOS });
    consultas.length = 0;
    entrarComo(['ESTUDIANTE']);
    const deEstudiante = await enviar(DATOS);

    expect([sinSesion.statusCode, deEstudiante.statusCode]).toEqual([401, 403]);
    expect(consultas).toEqual([]);
  });

  it('caso 384: con los tres datos, la forma es válida', async () => {
    for (const desdeInicioMs of [0, 5000, MAXIMO]) {
      consultas.length = 0;
      await enviar({ ...DATOS, desdeInicioMs });
      // Pasó la validación: llegó a buscar la práctica, que la base simulada no tiene.
      expect(consultas).not.toEqual([]);
    }
  });

  it('caso 386: si falta, sobra o está mal un dato, 400 sin repetirlo', async () => {
    const rechaza = async (datos: object, campo: string, mensaje = REVISE) => {
      const r = await enviar(datos);
      expect(r.statusCode).toBe(400);
      expect(r.json().errores).toEqual([{ campo, mensaje }]);
      expect(r.body).not.toContain('valor-raro');
    };

    for (const campo of Object.keys(DATOS)) {
      const { [campo]: _quitado, ...resto } = DATOS;
      await rechaza(resto, campo);
      await rechaza({ ...DATOS, [campo]: null }, campo);
    }
    await rechaza({ ...DATOS, moduloId: 'valor-raro' }, 'moduloId');
    for (const signo of ['', 'valor-raro-', '\0']) await rechaza({ ...DATOS, signo }, 'signo');
    for (const desdeInicioMs of [-1, 1.5, MAXIMO + 1])
      await rechaza({ ...DATOS, desdeInicioMs }, 'desdeInicioMs');
    // El estudiante sale de la sesión y la hora la pone el servidor.
    for (const campo of ['estudianteId', 'primeraPresentacionEn', 'valor-raro'])
      await rechaza({ ...DATOS, [campo]: 1 }, 'cuerpo', DE_MAS);
    expect((await enviar(DATOS, '/v1/sesiones-practica/x/presentaciones')).statusCode).toBe(400);
    expect(consultas).toEqual([]);
  });

  it('casos 384 y 401: el contrato describe la operación y el avance', async () => {
    const { paths, components } = (await app.inject({ method: 'GET', url: '/docs-json' })).json();
    const { schemas } = components;
    const operacion = paths['/v1/sesiones-practica/{id}/presentaciones'].post;

    expect(operacion.summary).toBeTruthy();
    expect(operacion.security).toEqual([{ cookie: [] }]);
    expect(Object.keys(operacion.responses).sort()).toEqual(
      ['204', '400', '401', '403', '404', '409', '422'].sort(),
    );
    expect(schemas.DatosDeLaPresentacion).toMatchObject({
      required: ['moduloId', 'signo', 'desdeInicioMs'],
      additionalProperties: false,
    });
    const conflicto = operacion.responses['409'].content['application/problem+json'].schema;
    expect(conflicto.properties.motivo.enum).toEqual(['PRACTICA_TERMINADA']);

    expect(schemas.PracticaAbierta.required).toContain('avance');
    expect(schemas.PracticaAbierta.properties.avance).toMatchObject({
      type: 'array',
      items: { $ref: '#/components/schemas/ModuloDelAvance' },
    });
    const { ModuloDelAvance, SignoDelAvance } = schemas;
    expect(ModuloDelAvance.required).toEqual([
      'id',
      'codigo',
      'nombre',
      'lecturaCompleta',
      'aprobado',
      'signos',
    ]);
    expect(ModuloDelAvance.properties.signos.items).toEqual({
      $ref: '#/components/schemas/SignoDelAvance',
    });
    expect(SignoDelAvance.required).toEqual(['signo', 'presentado', 'acertado']);
  });
});
