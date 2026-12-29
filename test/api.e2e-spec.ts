import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { crearApp } from './soporte/crear-app.js';

describe('API (e2e)', () => {
  let app: NestFastifyApplication;

  afterEach(async () => {
    await app?.close();
  });

  it('GET /v1/salud responde 200 cuando la base de datos responde', async () => {
    app = await crearApp();
    const r = await app.inject({ method: 'GET', url: '/v1/salud' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ estado: 'ok', baseDeDatos: 'ok', version: expect.any(String) });
  });

  it('GET /v1/salud responde 503 en formato Problem Details si la base no responde', async () => {
    app = await crearApp({ baseResponde: false });
    const r = await app.inject({ method: 'GET', url: '/v1/salud' });
    expect(r.statusCode).toBe(503);
    expect(r.headers['content-type']).toContain('application/problem+json');
    expect(r.json()).toEqual({
      type: 'about:blank',
      title: 'Servicio no disponible',
      status: 503,
      detail: 'La base de datos no responde.',
      instance: '/v1/salud',
    });
  });

  it('una ruta inexistente responde 404 con el detalle en español', async () => {
    app = await crearApp();
    const r = await app.inject({ method: 'GET', url: '/v1/no-existe' });
    expect(r.statusCode).toBe(404);
    expect(r.json()).toMatchObject({
      title: 'Recurso no encontrado',
      detail: 'No existe la ruta GET /v1/no-existe',
    });
  });

  it('permite peticiones del frontend (CORS)', async () => {
    app = await crearApp();
    const r = await app.inject({
      method: 'GET',
      url: '/v1/salud',
      headers: { origin: 'http://localhost:5173' },
    });
    expect(r.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(r.headers['access-control-allow-credentials']).toBe('true');
  });

  it('publica el contrato OpenAPI en /docs-json', async () => {
    app = await crearApp();
    const r = await app.inject({ method: 'GET', url: '/docs-json' });
    expect(r.statusCode).toBe(200);
    expect(Object.keys(r.json().paths)).toEqual([
      '/v1/salud',
      '/v1/sesion-acceso',
      '/v1/sesion-acceso/renovacion',
      '/v1/recuperacion-contrasena',
      '/v1/recuperacion-contrasena/cambio',
      '/v1/usuarios',
      '/v1/tutores',
      '/v1/estudiantes',
      '/v1/estudiantes/cuentas-de-prueba',
      '/v1/estudiantes/registros-previos',
      '/v1/estudiantes/{id}/autorizacion-acudiente',
      '/v1/estudiantes/{id}/activacion',
      '/v1/estudiantes/{id}/codigo',
      '/v1/estudiantes/{id}/tutores',
      '/v1/estudiantes/{id}/tutores/{tutorId}',
      '/v1/grupos',
      '/v1/grupos/{id}',
      '/v1/grupos/{id}/estudiantes',
      '/v1/grupos/{id}/estudiantes/{estudianteId}',
      '/v1/sesiones-practica',
      '/v1/sesiones-practica/{id}',
      '/v1/sesiones-practica/{id}/actividad',
      '/v1/sesiones-practica/{id}/desconexiones',
      '/v1/sesiones-practica/{id}/cierre',
      '/v1/sesiones-practica/{id}/intentos',
      '/v1/sesiones-practica/{id}/presentaciones',
    ]);
  });
});
