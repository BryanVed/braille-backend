import { randomUUID } from 'node:crypto';
import { Body, Controller, Get, Post } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { inject, vi } from 'vitest';
import { z } from 'zod';
import { ROLES } from '../../src/carga-inicial/catalogo.js';
import { Roles } from '../../src/comun/acceso.js';
import type { NombreRol } from '../../src/comun/roles.js';
import type { Configuracion } from '../../src/config/configuracion.js';
import type { MedioAcceso } from '../../src/generated/prisma/client.js';
import { SesionesService } from '../../src/identidad/sesiones.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { crearApp } from '../soporte/crear-app.js';

// La API completa sobre `braille_pruebas_api`. Guarda filas: cada prueba crea una persona nueva y abre
// su sesión con el servicio que usará la entrada (RF-56). Solo se fija la fecha, no los temporizadores.

@Controller('roles')
class ControladorDeRoles {
  @Get('estudiante')
  @Roles('ESTUDIANTE')
  estudiante(): void {}

  @Get('tutor')
  @Roles('TUTOR')
  tutor(): void {}

  @Get('administrador')
  @Roles('ADMINISTRADOR')
  administrador(): void {}

  @Post('tutor')
  @Roles('TUTOR')
  conCuerpo(@Body({ schema: z.strictObject({ a: z.string() }) }) _cuerpo: unknown): void {}
}

/** Instante a tantos segundos de la entrada. */
const ENTRADA = new Date('2026-01-15T10:00:00Z');
const tras = (hora: string): Date => {
  const [h = 0, m = 0, s = 0] = hora.split(':').map(Number);
  return new Date(ENTRADA.getTime() + ((h * 60 + m) * 60 + s) * 1000);
};

describe('Acceso con sesiones reales (ADR-0021, RF-29, RN-03)', () => {
  let app: NestFastifyApplication;
  let db: PrismaService;

  beforeAll(async () => {
    db = new PrismaService({ urlBaseDeDatos: inject('urlBaseDePruebasApi') } as Configuracion);
    app = await crearApp({ base: db, controladores: [ControladorDeRoles] });
  });
  afterAll(() => app?.close());
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: ENTRADA }));
  afterEach(() => void vi.useRealTimers());

  async function crearCuenta(...roles: NombreRol[]): Promise<string> {
    const { id } = await db.usuario.create({
      data: {
        id: randomUUID(),
        nombreOSeudonimo: 'Ana',
        esMenorEdad: false,
        estadoCuenta: 'ACTIVA',
        fechaRegistro: ENTRADA,
        roles: {
          create: roles.map((rol) => ({ rolId: idDe(rol), fechaAsignacion: ENTRADA })),
        },
      },
    });
    return id;
  }
  const idDe = (rol: NombreRol) => ROLES.find((r) => r.nombre === rol.toLowerCase())!.id;

  async function entrar(usuarioId: string, medio: MedioAcceso = 'CONTRASENA'): Promise<string> {
    const token = await app.get(SesionesService, { strict: false }).abrir(db, { usuarioId, medio });
    if (!token) throw new Error('No se abrió la sesión.');
    return token;
  }

  const pedir = (token: string, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) =>
    app.inject({
      method,
      url: `/v1/${url}`,
      headers: { cookie: `__Host-sesion_acceso=${token}` },
      ...(payload && { payload }),
    });
  const consultar = (token: string) => pedir(token, 'GET', 'sesion-acceso');
  const renovar = (token: string) => pedir(token, 'POST', 'sesion-acceso/renovacion');
  const estado = async (token: string, url: string) => (await pedir(token, 'GET', url)).statusCode;

  const actividad = async (usuarioId: string) =>
    (await db.sesionAcceso.findFirstOrThrow({ where: { usuarioId } })).ultimaActividadEn;

  describe('roles', () => {
    const OPERACIONES = ['roles/estudiante', 'roles/tutor', 'roles/administrador'];

    it.each([
      ['CODIGO', [200, 403, 403]],
      ['CONTRASENA', [403, 200, 200]],
    ] as const)('con %s solo abre lo que esa credencial permite', async (medio, esperados) => {
      const cuenta = await crearCuenta('ESTUDIANTE', 'TUTOR', 'ADMINISTRADOR');
      const token = await entrar(cuenta, medio);

      const estados: number[] = [];
      for (const url of OPERACIONES) estados.push(await estado(token, url));

      expect(estados).toEqual(esperados);
    });

    it('el rechazo por rol dice qué hacer', async () => {
      const r = await pedir(await entrar(await crearCuenta('TUTOR')), 'GET', 'roles/estudiante');

      expect(r.json()).toEqual({
        type: 'about:blank',
        title: 'Sin permiso',
        status: 403,
        detail:
          'Su sesión no permite esta acción. Si tiene otra cuenta u otra forma de entrar que la permita, salga y entre con ella.',
        instance: '/v1/roles/estudiante',
      });
    });

    it('quitar el rol cierra el acceso en la petición siguiente', async () => {
      const cuenta = await crearCuenta('TUTOR');
      const token = await entrar(cuenta);
      expect(await estado(token, 'roles/tutor')).toBe(200);

      await db.usuarioRol.deleteMany({ where: { usuarioId: cuenta } });

      expect(await estado(token, 'roles/tutor')).toBe(401);
    });

    it('una cuenta que deja de estar activa pierde el acceso en la petición siguiente', async () => {
      const cuenta = await crearCuenta('TUTOR');
      const token = await entrar(cuenta);
      expect(await estado(token, 'roles/tutor')).toBe(200);

      await db.usuario.update({
        where: { id: cuenta },
        data: { estadoCuenta: 'PENDIENTE_APROBACION' },
      });

      expect(await estado(token, 'roles/tutor')).toBe(401);
    });

    it('quitar uno de dos roles deja el otro', async () => {
      const cuenta = await crearCuenta('TUTOR', 'ADMINISTRADOR');
      const token = await entrar(cuenta);

      await db.usuarioRol.deleteMany({
        where: { usuarioId: cuenta, rolId: idDe('ADMINISTRADOR') },
      });

      expect(await estado(token, 'roles/tutor')).toBe(200);
      expect(await estado(token, 'roles/administrador')).toBe(403);
    });
  });

  describe('plazos', () => {
    it('consultar informa los segundos que quedan y no cuenta como actividad', async () => {
      const cuenta = await crearCuenta('TUTOR', 'ADMINISTRADOR');
      const token = await entrar(cuenta);
      vi.setSystemTime(tras('00:10:00'));

      const r = await consultar(token);

      expect(r.statusCode).toBe(200);
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.json()).toEqual({
        usuario: { id: cuenta, nombre: 'Ana' },
        roles: ['TUTOR', 'ADMINISTRADOR'],
        segundosParaInactividad: 3000,
        segundosParaLimite: 85_800,
      });
      expect(await actividad(cuenta)).toEqual(ENTRADA);
    });

    it('renovar a los 59:59 devuelve la hora completa', async () => {
      const cuenta = await crearCuenta('ESTUDIANTE');
      const token = await entrar(cuenta, 'CODIGO');
      vi.setSystemTime(tras('00:59:59'));

      const r = await renovar(token);

      expect(r.statusCode).toBe(200);
      expect(r.json()).toMatchObject({ segundosParaInactividad: 3600, roles: ['ESTUDIANTE'] });
      expect(await actividad(cuenta)).toEqual(tras('00:59:59'));
    });

    it('a los 60:00 ya no se puede consultar ni renovar', async () => {
      const token = await entrar(await crearCuenta('TUTOR'));
      vi.setSystemTime(tras('01:00:00'));

      expect((await consultar(token)).statusCode).toBe(401);
      expect((await renovar(token)).statusCode).toBe(401);
    });

    it('renovar no extiende las 24 horas', async () => {
      const cuenta = await crearCuenta('TUTOR');
      const token = await entrar(cuenta);
      await db.sesionAcceso.updateMany({
        where: { usuarioId: cuenta },
        data: { ultimaActividadEn: tras('23:49:59') },
      });
      vi.setSystemTime(tras('23:59:59'));

      const r = await renovar(token);
      expect(r.statusCode).toBe(200);
      expect(r.json().segundosParaLimite).toBe(1);

      vi.setSystemTime(tras('24:00:00'));
      expect((await renovar(token)).statusCode).toBe(401);
    });

    it('cuenta como actividad lo autorizado, aunque sus datos sean inválidos', async () => {
      const cuenta = await crearCuenta('TUTOR');
      const token = await entrar(cuenta);
      vi.setSystemTime(tras('00:10:00'));

      expect(await estado(token, 'roles/administrador')).toBe(403);
      expect(await actividad(cuenta)).toEqual(ENTRADA);

      expect((await pedir(token, 'POST', 'roles/tutor', { b: 1 })).statusCode).toBe(400);
      expect(await actividad(cuenta)).toEqual(tras('00:10:00'));
    });

    describe('caso 164: una consulta que se abre desde otro sitio', () => {
      const abrirDesde = (
        token: string,
        method: 'GET' | 'HEAD' | 'POST',
        headers: Record<string, string>,
      ) =>
        app.inject({
          method,
          url: `/v1/${method === 'POST' ? 'sesion-acceso/renovacion' : 'roles/tutor'}`,
          headers: { cookie: `__Host-sesion_acceso=${token}`, ...headers },
        });

      it.each(['GET', 'HEAD'] as const)(
        '%s responde, pero no extiende la sesión',
        async (metodo) => {
          const cuenta = await crearCuenta('TUTOR');
          const token = await entrar(cuenta);
          vi.setSystemTime(tras('00:59:59'));

          const r = await abrirDesde(token, metodo, { 'sec-fetch-site': 'cross-site' });

          expect(r.statusCode).toBe(200);
          expect(await actividad(cuenta)).toEqual(ENTRADA);
          vi.setSystemTime(tras('01:00:00'));
          expect(await estado(token, 'roles/tutor')).toBe(401);
        },
      );

      it.each(['same-origin', 'same-site', 'none', undefined])(
        'con Sec-Fetch-Site: %s sí cuenta como actividad',
        async (sitio) => {
          const cuenta = await crearCuenta('TUTOR');
          const token = await entrar(cuenta);
          vi.setSystemTime(tras('00:10:00'));

          await abrirDesde(token, 'GET', sitio ? { 'sec-fetch-site': sitio } : {});

          expect(await actividad(cuenta)).toEqual(tras('00:10:00'));
        },
      );

      it('una acción que envía el sitio sigue contando', async () => {
        const cuenta = await crearCuenta('TUTOR');
        const token = await entrar(cuenta);
        vi.setSystemTime(tras('00:10:00'));

        const r = await abrirDesde(token, 'POST', {
          'sec-fetch-site': 'cross-site',
          origin: 'http://localhost:5173',
        });

        expect(r.statusCode).toBe(200);
        expect(await actividad(cuenta)).toEqual(tras('00:10:00'));
      });
    });
  });

  describe('salir', () => {
    it('cierra solo ese navegador, se puede repetir y la cookie copiada ya no sirve', async () => {
      const cuenta = await crearCuenta('TUTOR');
      const [uno, otro] = [await entrar(cuenta), await entrar(cuenta)];

      const salidas = [
        await pedir(uno, 'DELETE', 'sesion-acceso'),
        await pedir(uno, 'DELETE', 'sesion-acceso'),
      ];

      expect(salidas.map((r) => r.statusCode)).toEqual([204, 204]);
      expect((await consultar(uno)).statusCode).toBe(401);
      expect((await consultar(otro)).statusCode).toBe(200);
    });
  });
});
