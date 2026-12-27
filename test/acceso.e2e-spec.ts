import { randomUUID } from 'node:crypto';
import {
  Controller,
  createParamDecorator,
  Delete,
  Get,
  UseInterceptors,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { vi } from 'vitest';
import {
  Publica,
  Roles,
  sesionDeLaPeticion,
  SesionActual,
  type SesionVigente,
} from '../src/comun/acceso.js';
import { CookieDeSesion } from '../src/identidad/cookie-de-sesion.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { crearApp } from './soporte/crear-app.js';
import { entradasSinEsquema } from './soporte/entradas-sin-esquema.js';
import { operacionesSinAcceso } from './soporte/operaciones-sin-acceso.js';

// Sin base real: aquí ninguna sesión existe. Los roles y los plazos se prueban en
// `test/bd/acceso.bd-spec.ts`.
const SITIO = 'http://localhost:5173';
const COOKIE_BORRADA =
  '__Host-sesion_acceso=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax';
const SIN_SESION = 'No hay una sesión abierta o ya venció. Entre otra vez para continuar.';

/** Nombre de cada operación de prueba que llegó a ejecutarse. */
const ejecutadas: string[] = [];
let cookie: CookieDeSesion;

const ponerCookie: NestInterceptor = {
  intercept(contexto, siguiente) {
    cookie.poner(contexto.switchToHttp().getResponse<object>(), 'token-de-prueba');
    return siguiente.handle();
  },
};

@Controller('acceso')
class ControladorDeAcceso {
  @Get('sin-declarar')
  sinDeclarar(): void {
    ejecutadas.push('sin-declarar');
  }

  @Get('contradictoria')
  @Publica()
  @Roles('TUTOR')
  contradictoria(): void {
    ejecutadas.push('contradictoria');
  }

  @Get('tutor')
  @Roles('TUTOR')
  deTutor(): void {
    ejecutadas.push('tutor');
  }

  @Get('cookie')
  @Publica()
  @UseInterceptors(ponerCookie)
  conCookie(): void {}

  @Delete('publica')
  @Publica()
  publica(): void {
    ejecutadas.push('publica');
  }
}

const Otro = createParamDecorator((_: unknown, contexto: ExecutionContext) =>
  contexto.switchToHttp().getRequest<object>(),
);

@Controller('parametros')
class ControladorDeParametros {
  @Get('sesion')
  @Roles('TUTOR')
  sesion(@SesionActual() _sesion: SesionVigente): void {}

  @Get('sesion-con-datos')
  @Roles('TUTOR')
  sesionConDatos(@SesionActual('cuerpo') _sesion: SesionVigente): void {}

  @Get('otro')
  @Roles('TUTOR')
  otro(@Otro() _peticion: unknown): void {}

  @Get('sesion-en-publica')
  @Publica()
  sesionEnPublica(@SesionActual() _sesion: SesionVigente): void {
    ejecutadas.push('sesion-en-publica');
  }
}

describe('Acceso (ADR-0021, RF-29)', () => {
  let app: NestFastifyApplication;
  const registro: string[] = [];
  const consultas: string[] = [];

  beforeAll(async () => {
    app = await crearApp({
      registro,
      consultas,
      controladores: [ControladorDeAcceso, ControladorDeParametros],
    });
    cookie = app.get(CookieDeSesion, { strict: false });
  });
  afterAll(() => app?.close());
  beforeEach(() => {
    ejecutadas.length = registro.length = consultas.length = 0;
  });

  const conCookie = (token: string) => ({ cookie: `__Host-sesion_acceso=${token}` });
  const salir = (headers: Record<string, string> = {}, en = app) =>
    en.inject({ method: 'DELETE', url: '/v1/sesion-acceso', headers });

  const noAutenticado = (instance: string) => ({
    type: 'about:blank',
    title: 'No autenticado',
    status: 401,
    detail: SIN_SESION,
    instance,
  });

  /** Corre la prueba con otra API cuya base no responde. */
  async function conLaBaseCaida(trabajo: (caida: NestFastifyApplication) => Promise<void>) {
    // El registrador de Nest es global: con el mismo arreglo, las pruebas siguientes lo conservan.
    const caida = await crearApp({
      baseResponde: false,
      registro,
      controladores: [ControladorDeAcceso],
    });
    try {
      await trabajo(caida);
    } finally {
      await caida.close();
    }
  }

  describe('sin una sesión vigente', () => {
    const OPERACIONES = [
      ['GET', '/v1/sesion-acceso'],
      ['POST', '/v1/sesion-acceso/renovacion'],
      ['GET', '/v1/acceso/tutor'],
    ] as const;

    it.each(OPERACIONES)('%s %s responde 401 sin cookie', async (method, url) => {
      const r = await app.inject({ method, url });

      expect(r.statusCode).toBe(401);
      expect(r.headers['content-type']).toContain('application/problem+json');
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.json()).toEqual(noAutenticado(url));
      expect(ejecutadas).toEqual([]);
    });

    it.each([
      ['vacía', ''],
      ['mal formada', '%ZZ"%00<a>'],
      ['muy larga', 'x'.repeat(8_000)],
      ['con un token desconocido', 'A'.repeat(43)],
    ])('una cookie %s recibe el mismo 401 y no se repite su valor', async (_caso, token) => {
      for (const [method, url] of OPERACIONES) {
        const r = await app.inject({ method, url, headers: conCookie(token) });

        expect(r.statusCode).toBe(401);
        expect(r.json()).toEqual(noAutenticado(url));
        if (token) expect(r.body + registro.join('\n')).not.toContain(token);
      }
      expect(ejecutadas).toEqual([]);
    });

    it('HEAD también exige la sesión', async () => {
      const r = await app.inject({ method: 'HEAD', url: '/v1/sesion-acceso' });

      expect(r.statusCode).toBe(401);
    });

    it('si se cierra mientras se comprueba, responde 401 y no ejecuta la operación', async () => {
      const vigente = {
        id: randomUUID(),
        usuarioId: randomUUID(),
        usuario: { nombreOSeudonimo: 'Ana', roles: [{ rol: { nombre: 'tutor' } }] },
        medio: 'CONTRASENA',
        ultimaActividadEn: new Date(),
        venceEn: new Date(Date.now() + 60_000),
      };
      // La primera consulta la encuentra; la que sigue a registrar la actividad, ya no.
      const { sesionAcceso } = app.get(PrismaService);
      const buscar = vi.spyOn(sesionAcceso, 'findUnique');
      buscar.mockResolvedValueOnce(vigente as never);

      const url = '/v1/acceso/tutor';
      const r = await app.inject({ method: 'GET', url, headers: conCookie('A'.repeat(43)) });

      const veces = buscar.mock.calls.length;
      buscar.mockRestore();
      expect(veces).toBe(2);
      expect(r.statusCode).toBe(401);
      expect(r.json()).toEqual(noAutenticado(url));
      expect(ejecutadas).toEqual([]);
    });

    it('si la base falla al comprobar la sesión, responde 500 y conserva la cookie', async () => {
      await conLaBaseCaida(async (caida) => {
        const url = '/v1/acceso/tutor';
        const r = await caida.inject({ method: 'GET', url, headers: conCookie('A'.repeat(43)) });

        expect(r.statusCode).toBe(500);
        expect(r.json()).toEqual({
          type: 'about:blank',
          title: 'Error interno',
          status: 500,
          instance: url,
        });
        expect(ejecutadas).toEqual([]);
        expect(r.headers).not.toHaveProperty('set-cookie');
      });
    });
  });

  describe('declaración del acceso', () => {
    it.each(['sin-declarar', 'contradictoria'])(
      'una operación %s queda cerrada y el registro dice qué falta',
      async (nombre) => {
        const url = `/v1/acceso/${nombre}`;
        for (const headers of [{}, conCookie('A'.repeat(43))]) {
          const r = await app.inject({ method: 'GET', url, headers });

          expect(r.statusCode).toBe(500);
          expect(r.json()).toEqual({
            type: 'about:blank',
            title: 'Error interno',
            status: 500,
            instance: url,
          });
        }
        expect(ejecutadas).toEqual([]);
        expect(consultas).toEqual([]);
        expect(registro.join('\n')).toContain('Declare @Roles o @Publica, solo uno:');
      },
    );

    it('la revisión de rutas las encuentra', () => {
      expect(operacionesSinAcceso(app)).toEqual([
        'ControladorDeAcceso.sinDeclarar',
        'ControladorDeAcceso.contradictoria',
      ]);
    });

    it('todas las operaciones de la API lo declaran', async () => {
      const real = await crearApp({ registro });
      try {
        expect(operacionesSinAcceso(real)).toEqual([]);
        expect(entradasSinEsquema(real)).toEqual([]);
      } finally {
        await real.close();
      }
    });

    it('la salud y una ruta inexistente no piden sesión', async () => {
      const salud = await app.inject({ method: 'GET', url: '/v1/salud' });
      const inexistente = await app.inject({ method: 'GET', url: '/v1/no-existe' });

      expect([salud.statusCode, inexistente.statusCode]).toEqual([200, 404]);
    });
  });

  describe('@SesionActual', () => {
    it('es el único decorador propio que se admite, y sin argumentos', () => {
      expect(entradasSinEsquema(app).sort()).toEqual([
        'ControladorDeParametros.otro: decorador propio',
        'ControladorDeParametros.sesionConDatos: decorador propio',
      ]);
    });

    it('no lee la petición y falla si no hay una sesión comprobada', async () => {
      const peticion = new Proxy(
        {},
        {
          get: (_, propiedad) => {
            throw new Error(`Leyó ${String(propiedad)}`);
          },
        },
      );
      const contexto = { switchToHttp: () => ({ getRequest: () => peticion }) };

      expect(() => sesionDeLaPeticion(undefined, contexto as ExecutionContext)).toThrow(
        '@SesionActual necesita @Roles',
      );
      const r = await app.inject({ method: 'GET', url: '/v1/parametros/sesion-en-publica' });
      expect(r.statusCode).toBe(500);
      expect(ejecutadas).toEqual([]);
    });
  });

  describe('cookie', () => {
    it('se escribe con los atributos del ADR-0021 y sin fecha de vencimiento', async () => {
      const r = await app.inject({ method: 'GET', url: '/v1/acceso/cookie' });

      expect(r.headers['set-cookie']).toBe(
        '__Host-sesion_acceso=token-de-prueba; Path=/; HttpOnly; Secure; SameSite=Lax',
      );
    });

    it.each([
      ['sin cookie', {}],
      ['con una que ya venció', conCookie('A'.repeat(43))],
    ])('salir %s responde 204 y la borra', async (_caso, headers) => {
      const r = await salir(headers);

      expect(r.statusCode).toBe(204);
      expect(r.body).toBe('');
      expect(r.headers['set-cookie']).toBe(COOKIE_BORRADA);
    });

    it('si la base falla al salir, la conserva para poder repetir', async () => {
      await conLaBaseCaida(async (caida) => {
        const r = await salir(conCookie('A'.repeat(43)), caida);

        expect(r.statusCode).toBe(500);
        expect(r.headers).not.toHaveProperty('set-cookie');
      });
    });
  });

  describe('peticiones de otros orígenes', () => {
    it.each([
      ['cross-site', { 'sec-fetch-site': 'cross-site', origin: 'http://ajeno.test' }],
      [
        'same-site fuera de la lista',
        { 'sec-fetch-site': 'same-site', origin: 'http://otro.localhost' },
      ],
      ['un Origin ajeno, sin Sec-Fetch-Site', { origin: 'http://ajeno.test' }],
      ['un Origin opaco, sin Sec-Fetch-Site', { origin: 'null' }],
    ])('rechaza %s y no ejecuta la operación', async (_caso, headers) => {
      for (const [method, url] of [
        ['DELETE', '/v1/sesion-acceso'],
        ['DELETE', '/v1/acceso/publica'],
        ['POST', '/v1/sesion-acceso/renovacion'],
      ] as const) {
        const r = await app.inject({
          method,
          url,
          headers: { ...headers, ...conCookie('A'.repeat(43)) },
        });

        expect(r.statusCode).toBe(403);
        expect(r.headers['content-type']).toContain('application/problem+json');
        expect(r.json()).toEqual({
          type: 'about:blank',
          title: 'Sin permiso',
          status: 403,
          detail:
            'La petición viene de un sitio no autorizado. Abra el sitio oficial y repita la acción desde allí.',
          instance: url,
        });
        expect(r.headers).not.toHaveProperty('set-cookie');
      }
      expect(ejecutadas).toEqual([]);
      expect(consultas).toEqual([]);
    });

    it.each([
      ['same-origin', { 'sec-fetch-site': 'same-origin' }],
      ['same-site desde un origen de la lista', { 'sec-fetch-site': 'same-site', origin: SITIO }],
      ['un Origin de la lista, sin Sec-Fetch-Site', { origin: SITIO }],
      ['sin ninguna de las dos cabeceras', {}],
    ])('acepta %s', async (_caso, headers) => {
      const r = await salir({ ...headers, ...conCookie('A'.repeat(43)) });

      expect(r.statusCode).toBe(204);
      expect(consultas).toEqual(['deleteMany']);
    });

    const consultaPrevia = (origin: string) =>
      app.inject({
        method: 'OPTIONS',
        url: '/v1/sesion-acceso',
        headers: { origin, 'access-control-request-method': 'DELETE' },
      });

    it('CORS permite al sitio enviar la cookie y salir', async () => {
      const r = await consultaPrevia(SITIO);

      expect(r.statusCode).toBe(204);
      expect(r.headers).toMatchObject({
        'access-control-allow-origin': SITIO,
        'access-control-allow-credentials': 'true',
        'access-control-allow-methods': 'GET, HEAD, POST, PATCH, DELETE',
      });
    });

    it('CORS no autoriza a un origen ajeno', async () => {
      const r = await consultaPrevia('http://ajeno.test');

      expect(r.headers).not.toHaveProperty('access-control-allow-origin');
    });
  });
});
