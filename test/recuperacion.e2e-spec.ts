import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { hash } from '@node-rs/argon2';
import { vi } from 'vitest';
import { CorreoService } from '../src/identidad/correo.service.js';
import { RecuperacionService } from '../src/identidad/recuperacion.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { aplazada } from './soporte/aplazada.js';
import { crearApp } from './soporte/crear-app.js';

// Sin base real: aquí ningún correo tiene cuenta y ningún enlace existe. Las cuentas, los enlaces y las
// carreras se prueban en `test/bd/recuperacion.bd-spec.ts`.
vi.mock('@node-rs/argon2', () => ({ hash: vi.fn(), verify: vi.fn() }));

const SOLICITUD = '/v1/recuperacion-contrasena';
const CAMBIO = '/v1/recuperacion-contrasena/cambio';
const CLAVE = 'Clave-secreta-1';
const TOKEN = 'token-secreto-'.padEnd(43, 'x');
const MINUTO = 60_000;
const INICIO = new Date('2026-01-15T10:00:00Z');
const RECIBIDA = {
  mensaje:
    'Si el correo está registrado, recibirá un enlace para crear una contraseña nueva. ' +
    'El enlace sirve una sola vez y tiene un tiempo límite.',
};

const problema = (instance: string, status: number, title: string, detail: string) => ({
  type: 'about:blank',
  title,
  status,
  detail,
  instance,
});
const NO_SIRVE = problema(
  CAMBIO,
  410,
  'Ya no disponible',
  'Este enlace ya no sirve. Pida uno nuevo.',
);
const demasiadas = (instance: string, minutos: string) =>
  problema(
    instance,
    429,
    'Demasiadas solicitudes',
    `Hubo demasiadas solicitudes. Espere ${minutos} y vuelva a intentarlo.`,
  );

describe('Recuperación de la contraseña (RF-56, RN-13, RNF-06)', () => {
  let app: NestFastifyApplication;
  const registro: string[] = [];
  const consultas: string[] = [];
  let prueba = 0;
  let direcciones = 0;
  let ip: string;

  beforeAll(async () => {
    app = await crearApp({ registro, consultas });
  });
  afterAll(() => app?.close());
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: INICIO });
    vi.mocked(hash).mockReset();
    registro.length = consultas.length = 0;
    // Los contadores duran lo que dura la API: cada prueba usa sus propias direcciones y su correo.
    prueba++;
    ip = otraIp();
  });
  afterEach(async () => {
    await terminarEnvios();
    vi.restoreAllMocks();
    vi.useRealTimers();
    // Caso 128: ninguna prueba deja datos personales ni secretos en el registro.
    const escrito = registro.join('\n');
    for (const dato of ['@ejemplo.test', CLAVE, 'token-secreto', '203.0.113.'])
      expect(escrito).not.toContain(dato);
  });

  const terminarEnvios = (en = app) =>
    en.get(RecuperacionService, { strict: false }).terminarEnvios();
  const otraIp = () => `203.0.113.${++direcciones}`;
  const tras = (milisegundos: number) =>
    void vi.setSystemTime(new Date(INICIO.getTime() + milisegundos));

  interface Peticion {
    desde?: string;
    headers?: Record<string, string>;
    en?: NestFastifyApplication;
  }
  const enviar = (
    url: string,
    payload: unknown,
    { desde = ip, headers, en = app }: Peticion = {},
  ) =>
    en.inject({
      method: 'POST',
      url,
      remoteAddress: desde,
      payload: payload as object,
      ...(headers && { headers }),
    });
  const correoDe = (quien: number | string = 'ana') => `${quien}-${prueba}@ejemplo.test`;
  const pedir = (correo = correoDe(), opciones: Peticion = {}) =>
    enviar(SOLICITUD, { correo }, opciones);
  const usar = (opciones: Peticion = {}, token = TOKEN) =>
    enviar(CAMBIO, { token, contrasena: CLAVE }, opciones);
  async function estados(veces: number, accion: () => ReturnType<typeof enviar>) {
    const vistos: number[] = [];
    for (let i = 0; i < veces; i++) vistos.push((await accion()).statusCode);
    return vistos;
  }
  const repetir = (estado: number, veces: number) => Array.from({ length: veces }, () => estado);

  const DE_MAS = {
    campo: 'cuerpo',
    mensaje: 'Se envió un dato que no se esperaba. Revise los datos e intente de nuevo.',
  };
  const SIN_CUERPO = {
    campo: 'cuerpo',
    mensaje: 'Faltan los datos o no tienen el formato esperado. Revíselos e intente de nuevo.',
  };
  const invalida = (instance: string, errores: object[]) => ({
    type: 'about:blank',
    title: 'Solicitud inválida',
    status: 400,
    instance,
    errores,
  });

  describe('pedir el enlace', () => {
    it('un correo sin cuenta recibe 202, sin cookie, sin caché y sin envío', async () => {
      const enviado = vi.spyOn(app.get(CorreoService, { strict: false }), 'enviar');

      const r = await pedir();
      await terminarEnvios();

      expect(r.statusCode).toBe(202);
      expect(r.json()).toEqual(RECIBIDA);
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.headers).not.toHaveProperty('set-cookie');
      expect(enviado).not.toHaveBeenCalled();
      expect(consultas).toEqual(['$queryRaw']);
    });

    it('caso 103: responde sin esperar a la base', async () => {
      const { promesa, resolver } = aplazada();
      const buscar = vi
        .spyOn(app.get(PrismaService), '$transaction')
        .mockReturnValueOnce(promesa as never);

      const r = await pedir();

      expect(r.statusCode).toBe(202);
      expect(buscar).toHaveBeenCalledTimes(1);
      let termino = false;
      const pendientes = terminarEnvios().then(() => (termino = true));
      await new Promise(setImmediate);
      expect(termino).toBe(false);
      resolver();
      await pendientes;
    });

    it('caso 108: si la base falla después, queda en el registro sin el correo', async () => {
      const correo = correoDe();
      const error = new Error(`Falló ${correo} desde ${ip}`);
      vi.spyOn(app.get(PrismaService), '$transaction').mockRejectedValueOnce(error);

      const r = await pedir(correo);
      await terminarEnvios();

      expect(r.statusCode).toBe(202);
      expect(r.json()).toEqual(RECIBIDA);
      expect(registro.join('\n')).toContain('No se pudo enviar un enlace de recuperación');
    });

    it('al apagar la API, espera los envíos en curso', async () => {
      const otra = await crearApp({ registro });
      const [uno, dos] = [aplazada(), aplazada()];
      vi.spyOn(otra.get(PrismaService), '$transaction')
        .mockReturnValueOnce(uno.promesa as never)
        .mockReturnValueOnce(dos.promesa as never);
      expect((await pedir(undefined, { en: otra })).statusCode).toBe(202);

      let apagada = false;
      const cierre = otra.close().then(() => (apagada = true));
      await new Promise(setImmediate);
      // Mientras espera, la API todavía recibe solicitudes.
      expect((await pedir(undefined, { en: otra })).statusCode).toBe(202);
      for (const envio of [uno, dos]) {
        expect(apagada).toBe(false);
        envio.resolver();
        await new Promise(setImmediate);
      }
      await cierre;
    });

    const SIN_CORREO = { campo: 'correo', mensaje: 'Escriba su correo.' };
    it.each([
      ['falta el correo', {}, [SIN_CORREO]],
      ['el correo solo tiene espacios', { correo: '  ' }, [SIN_CORREO]],
      ['el correo no es un texto', { correo: ['valor-raro'] }, [SIN_CORREO]],
      [
        'el correo está incompleto',
        { correo: 'valor-raro@' },
        [{ campo: 'correo', mensaje: 'Escriba el correo completo, como nombre@ejemplo.com.' }],
      ],
      [
        'el correo tiene 255 caracteres',
        { correo: `${'a'.repeat(242)}@ejemplo.test` },
        [{ campo: 'correo', mensaje: 'Use 254 caracteres como máximo.' }],
      ],
      ['hay un campo de más', { correo: 'ana@ejemplo.test', 'valor-raro': 'valor-raro' }, [DE_MAS]],
      ['el cuerpo es una lista', ['valor-raro'], [SIN_CUERPO]],
    ])('caso 109: si %s, dice qué corregir', async (_caso, payload, errores) => {
      const r = await enviar(SOLICITUD, payload);

      expect(r.statusCode).toBe(400);
      expect(r.json()).toEqual(invalida(SOLICITUD, errores));
      expect(r.body).not.toContain('valor-raro');
      expect(consultas).toEqual([]);
    });
  });

  it('caso 110: en producción responde 503 sin contar, buscar ni mostrar nada', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const terminal = vi.spyOn(console, 'log');
    const produccion = await crearApp({ registro, consultas });
    vi.unstubAllEnvs();
    try {
      const r = await pedir(undefined, { en: produccion });
      expect(r.statusCode).toBe(503);
      expect(r.headers).not.toHaveProperty('retry-after');
      expect(r.json()).toEqual(
        problema(
          SOLICITUD,
          503,
          'Servicio no disponible',
          'Por ahora no se puede recuperar la contraseña, porque el envío de correos no está ' +
            'disponible. Pida ayuda a un administrador.',
        ),
      );
      expect(await estados(25, () => pedir(undefined, { en: produccion }))).toEqual(
        repetir(503, 25),
      );
      await terminarEnvios(produccion);
      expect(consultas).toEqual([]);
      expect(terminal).not.toHaveBeenCalled();

      const invalido = await pedir('ana', { en: produccion });
      expect(invalido.statusCode).toBe(400);
    } finally {
      await produccion.close();
    }
  });

  describe('usar un enlace que no existe', () => {
    it.each([
      ['con la forma de los reales', TOKEN],
      ['corto', 'x'],
      ['muy largo', 'x'.repeat(8_000)],
      ['con otros caracteres', '../%00 «ñ»'],
    ])('caso 114: %s recibe 410, sin calcular Argon2id', async (_caso, token) => {
      const r = await usar({}, token);

      expect(r.statusCode).toBe(410);
      expect(r.headers['content-type']).toContain('application/problem+json');
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.headers).not.toHaveProperty('set-cookie');
      expect(r.json()).toEqual(NO_SIRVE);
      expect(hash).not.toHaveBeenCalled();
      expect(consultas).toEqual(['tokenRecuperacion']);
    });

    const falta = (mensaje: string) => ({ campo: 'contrasena', mensaje });
    const CORTA = falta('Use al menos 8 caracteres.');
    const SIN_MAYUSCULA = falta('Agregue una letra mayúscula.');
    const SIN_SIMBOLO = falta(
      'Agregue un símbolo, como punto, guion o asterisco. Los espacios y las tildes no cuentan.',
    );
    const SIN_CLAVE = falta('Escriba su contraseña.');
    const SIN_TOKEN = {
      campo: 'token',
      mensaje: 'Falta el enlace. Ábralo otra vez desde el correo.',
    };

    it.each([
      [
        'la contraseña no cumple nada',
        { token: TOKEN, contrasena: 'raro' },
        [CORTA, SIN_MAYUSCULA, SIN_SIMBOLO],
      ],
      [
        'la contraseña es larga y tiene un salto de línea',
        { token: TOKEN, contrasena: `Raro-\n${'x'.repeat(123)}` },
        [
          falta('Use 128 caracteres como máximo.'),
          falta('Quite las tabulaciones y los saltos de línea.'),
        ],
      ],
      ['falta la contraseña', { token: TOKEN }, [SIN_CLAVE]],
      ['la contraseña no es un texto', { token: TOKEN, contrasena: 12345678 }, [SIN_CLAVE]],
      ['falta el token', { contrasena: CLAVE }, [SIN_TOKEN]],
      ['el token está vacío', { token: '', contrasena: CLAVE }, [SIN_TOKEN]],
      ['el token no es un texto', { token: { raro: 1 }, contrasena: CLAVE }, [SIN_TOKEN]],
      ['hay un campo de más', { token: TOKEN, contrasena: CLAVE, raro: 'raro' }, [DE_MAS]],
      ['el cuerpo es una lista', [TOKEN, CLAVE], [SIN_CUERPO]],
    ])('caso 116: si %s, responde 400 sin buscar el enlace', async (_caso, payload, errores) => {
      const r = await enviar(CAMBIO, payload);

      expect(r.statusCode).toBe(400);
      expect(r.json()).toEqual(invalida(CAMBIO, errores));
      for (const dato of ['raro', TOKEN, CLAVE, '12345678']) expect(r.body).not.toContain(dato);
      expect(consultas).toEqual([]);
      expect(hash).not.toHaveBeenCalled();
    });
  });

  describe('límites', () => {
    it('caso 122: la cuarta solicitud para un correo en 1 hora recibe 429', async () => {
      const correo = correoDe();
      const formas = [correo, ` ${correo.toUpperCase()} `, correo];
      for (const forma of formas)
        expect((await pedir(forma, { desde: otraIp() })).statusCode).toBe(202);
      await terminarEnvios();
      consultas.length = 0;

      const r = await pedir(correo, { desde: otraIp() });
      expect(r.statusCode).toBe(429);
      expect(r.headers['retry-after']).toBe('3600');
      expect(r.json()).toEqual(demasiadas(SOLICITUD, '60 minutos'));
      await terminarEnvios();
      expect(consultas).toEqual([]);
      expect((await pedir(correoDe('otra'))).statusCode).toBe(202);

      tras(60 * MINUTO - 1_000);
      expect((await pedir(correo)).json()).toEqual(demasiadas(SOLICITUD, '1 minuto'));
      tras(60 * MINUTO);
      expect(await estados(4, () => pedir(correo))).toEqual([202, 202, 202, 429]);
    });

    it('caso 123: la solicitud 21 desde una IP en 1 hora recibe 429', async () => {
      let n = 0;
      const conOtroCorreo = () => pedir(correoDe(++n));
      expect(await estados(20, conOtroCorreo)).toEqual(repetir(202, 20));

      const r = await conOtroCorreo();
      expect(r.statusCode).toBe(429);
      expect(r.headers['retry-after']).toBe('3600');
      expect(r.json()).toEqual(demasiadas(SOLICITUD, '60 minutos'));
      expect((await pedir(correoDe('otra'), { desde: otraIp() })).statusCode).toBe(202);
    });

    it('una solicitud rechazada o inválida no gasta el límite de la IP', async () => {
      await estados(10, () => pedir());
      await estados(10, () => pedir('ana'));
      let n = 0;

      expect(await estados(18, () => pedir(correoDe(++n)))).toEqual([...repetir(202, 17), 429]);
    });

    it('caso 124: después de 20 enlaces inválidos responde 429 sin buscar', async () => {
      expect(await estados(20, usar)).toEqual(repetir(410, 20));
      consultas.length = 0;

      const r = await usar();
      expect(r.statusCode).toBe(429);
      expect(r.headers['retry-after']).toBe('3600');
      expect(r.json()).toEqual(demasiadas(CAMBIO, '60 minutos'));
      expect(consultas).toEqual([]);
      expect((await usar({ desde: otraIp() })).statusCode).toBe(410);
      tras(60 * MINUTO);
      expect((await usar()).statusCode).toBe(410);
    });

    it('caso 124: de 25 usos simultáneos, solo 20 se comprueban', async () => {
      const respuestas = await Promise.all(Array.from({ length: 25 }, () => usar()));

      const vistos = respuestas.map((r) => r.statusCode).sort();
      expect(vistos).toEqual([...repetir(410, 20), ...repetir(429, 5)]);
      expect(consultas).toHaveLength(20);
    });

    it('caso 116: los datos inválidos no cuentan como usos fallidos', async () => {
      const invalidos = await estados(30, () => enviar(CAMBIO, { token: TOKEN, contrasena: '' }));

      expect(invalidos).toEqual(repetir(400, 30));
      expect(await estados(21, usar)).toEqual([...repetir(410, 20), 429]);
    });

    it('un error de la base no cuenta como uso fallido', async () => {
      const caida = await crearApp({ baseResponde: false, registro });
      try {
        const vistos = await estados(22, () => usar({ en: caida }));

        expect(vistos).toEqual(repetir(500, 22));
      } finally {
        await caida.close();
      }
    });

    it('los usos correctos no cuentan como fallidos', async () => {
      const base = app.get(PrismaService);
      const cuenta = { usuarioId: randomUUID(), usuario: { correo: correoDe() } };
      vi.spyOn(base.tokenRecuperacion, 'findUnique').mockResolvedValue(cuenta as never);
      vi.spyOn(base, '$transaction').mockResolvedValue({ correo: correoDe() } as never);

      expect(await estados(25, usar)).toEqual(repetir(204, 25));
    });

    it('caso 125: las dos operaciones cuentan en las 120 peticiones por minuto', async () => {
      for (const url of [SOLICITUD, CAMBIO]) {
        expect(await estados(120, () => enviar(url, {}))).toEqual(repetir(400, 120));

        const r = await enviar(url, {});
        expect(r.statusCode).toBe(429);
        expect(r.headers['retry-after']).toBe('60');
        expect(r.json()).toEqual(demasiadas(url, '1 minuto'));
      }
    });

    it('no cree en X-Forwarded-For: otra dirección no abre más intentos', async () => {
      let n = 0;
      const conOtra = () => usar({ headers: { 'x-forwarded-for': `198.51.100.${++n}` } });

      expect(await estados(21, conOtra)).toEqual([...repetir(410, 20), 429]);
    });
  });

  it('caso 127: una petición de otro origen recibe 403, sin cambios ni conteo', async () => {
    const headers = { origin: 'http://ajeno.test', 'sec-fetch-site': 'cross-site' };

    expect(await estados(5, () => pedir(undefined, { headers }))).toEqual(repetir(403, 5));
    expect(await estados(25, () => usar({ headers }))).toEqual(repetir(403, 25));
    await terminarEnvios();
    expect(consultas).toEqual([]);
    expect((await usar({ headers })).json()).toEqual(
      problema(
        CAMBIO,
        403,
        'Sin permiso',
        'La petición viene de un sitio no autorizado. Abra el sitio oficial y repita la acción desde allí.',
      ),
    );
    expect(await estados(4, () => pedir())).toEqual([202, 202, 202, 429]);
    expect((await usar()).statusCode).toBe(410);
  });

  it('caso 129: el contrato describe las dos operaciones', async () => {
    const { paths, components } = (await app.inject({ method: 'GET', url: '/docs-json' })).json();
    const solicitud = paths[SOLICITUD].post;
    const cambio = paths[CAMBIO].post;
    const esquema = (nombre: string) => ({ $ref: `#/components/schemas/${nombre}` });

    expect(Object.keys(solicitud.responses).sort()).toEqual(['202', '400', '403', '429', '503']);
    expect(Object.keys(cambio.responses).sort()).toEqual(['204', '400', '403', '410', '429']);
    expect(solicitud.responses['202'].content['application/json'].schema).toEqual(
      esquema('SolicitudRecibida'),
    );
    for (const [operacion, nombre, campos] of [
      [solicitud, 'SolicitudDeRecuperacion', ['correo']],
      [cambio, 'CambioDeContrasena', ['token', 'contrasena']],
    ] as const) {
      expect(operacion.summary).toBeTruthy();
      expect(operacion).not.toHaveProperty('security');
      expect(operacion.responses['429'].headers).toHaveProperty('Retry-After');
      expect(operacion.requestBody).toMatchObject({
        required: true,
        content: { 'application/json': { schema: esquema(nombre) } },
      });
      expect(components.schemas[nombre]).toMatchObject({
        type: 'object',
        required: campos,
        additionalProperties: false,
      });
    }
  });
});
