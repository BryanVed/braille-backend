import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { hash, verify } from '@node-rs/argon2';
import { vi } from 'vitest';
import { crearApp } from './soporte/crear-app.js';

// Sin base real: aquí ningún correo tiene cuenta, y Argon2id se reemplaza para contar sus cálculos. Las
// cuentas, la sesión y las carreras se prueban en `test/bd/entrada.bd-spec.ts`.
vi.mock('@node-rs/argon2', () => ({ hash: vi.fn(), verify: vi.fn() }));

const SITIO = 'http://localhost:5173';
const URL_ENTRADA = '/v1/sesion-acceso';
const CORREO = 'ana@ejemplo.test';
const CLAVE = 'Clave-secreta-1';
const MINUTO = 60_000;
const INICIO = new Date('2026-01-15T10:00:00Z');

const problema = (status: number, title: string, detail: string) => ({
  type: 'about:blank',
  title,
  status,
  detail,
  instance: URL_ENTRADA,
});
const INCORRECTAS = problema(
  401,
  'No autenticado',
  'El correo o la contraseña no son correctos. Revise los datos y vuelva a intentarlo.',
);
const demasiados = (minutos: string) =>
  problema(
    429,
    'Demasiadas solicitudes',
    `Hubo demasiados intentos. Espere ${minutos} y vuelva a intentarlo.`,
  );
const DEMASIADAS = 'Hubo demasiadas solicitudes. Espere 1 minuto y vuelva a intentarlo.';

describe('Entrada con correo y contraseña (RF-56, RNF-06)', () => {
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
    vi.mocked(verify).mockReset().mockResolvedValue(false);
    registro.length = consultas.length = 0;
    // Los contadores duran lo que dura la API: cada prueba usa sus propias direcciones y su correo.
    prueba++;
    ip = otraIp();
  });
  afterEach(() => {
    vi.useRealTimers();
    // Caso 98: ninguna prueba deja datos personales ni secretos en el registro.
    const escrito = registro.join('\n');
    for (const dato of ['@ejemplo.test', CLAVE, '203.0.113.', 'token-anterior'])
      expect(escrito).not.toContain(dato);
  });

  const otraIp = () => `203.0.113.${++direcciones}`;
  const tras = (milisegundos: number) =>
    void vi.setSystemTime(new Date(INICIO.getTime() + milisegundos));

  interface Peticion {
    desde?: string;
    headers?: Record<string, string>;
    en?: NestFastifyApplication;
  }
  const enviar = (payload: unknown, { desde = ip, headers, en = app }: Peticion = {}) =>
    en.inject({
      method: 'POST',
      url: URL_ENTRADA,
      remoteAddress: desde,
      payload: payload as object,
      ...(headers && { headers }),
    });
  /** Un correo por prueba, para que los límites por correo no se mezclen. */
  const correoDe = (quien: number | string = 'ana') => `${quien}-${prueba}@ejemplo.test`;
  const entrar = (correo = correoDe(), opciones: Peticion = {}) =>
    enviar({ correo, contrasena: CLAVE }, opciones);
  async function estados(veces: number, accion: () => ReturnType<typeof entrar>) {
    const vistos: number[] = [];
    for (let i = 0; i < veces; i++) vistos.push((await accion()).statusCode);
    return vistos;
  }
  const repetir = (estado: number, veces: number) => Array.from({ length: veces }, () => estado);

  describe('datos inválidos', () => {
    const SIN_CORREO = { campo: 'correo', mensaje: 'Escriba su correo.' };
    const INCOMPLETO = {
      campo: 'correo',
      mensaje: 'Escriba el correo completo, como nombre@ejemplo.com.',
    };
    const SIN_CLAVE = { campo: 'contrasena', mensaje: 'Escriba su contraseña.' };
    const LARGA = { campo: 'contrasena', mensaje: 'Use 128 caracteres como máximo.' };

    it.each([
      ['falta el correo', { contrasena: CLAVE }, [SIN_CORREO]],
      ['el correo solo tiene espacios', { correo: '  ', contrasena: CLAVE }, [SIN_CORREO]],
      ['el correo no es un texto', { correo: 7, contrasena: CLAVE }, [SIN_CORREO]],
      ['el correo está incompleto', { correo: 'valor-raro@', contrasena: CLAVE }, [INCOMPLETO]],
      [
        'el correo tiene 255 caracteres',
        { correo: `${'a'.repeat(242)}@ejemplo.test`, contrasena: CLAVE },
        [{ campo: 'correo', mensaje: 'Use 254 caracteres como máximo.' }],
      ],
      ['falta la contraseña', { correo: CORREO }, [SIN_CLAVE]],
      ['la contraseña está vacía', { correo: CORREO, contrasena: '' }, [SIN_CLAVE]],
      ['la contraseña no es un texto', { correo: CORREO, contrasena: 12345678 }, [SIN_CLAVE]],
      [
        'la contraseña tiene 129 caracteres',
        { correo: CORREO, contrasena: `${CLAVE}${'x'.repeat(114)}` },
        [LARGA],
      ],
      ['faltan los dos', {}, [SIN_CORREO, SIN_CLAVE]],
      [
        'hay un campo de más',
        { correo: CORREO, contrasena: CLAVE, 'valor-raro': 'valor-raro' },
        [
          {
            campo: 'cuerpo',
            mensaje: 'Se envió un dato que no se esperaba. Revise los datos e intente de nuevo.',
          },
        ],
      ],
      [
        'el cuerpo es una lista',
        [CORREO, CLAVE],
        [
          {
            campo: 'cuerpo',
            mensaje:
              'Faltan los datos o no tienen el formato esperado. Revíselos e intente de nuevo.',
          },
        ],
      ],
    ])('si %s, dice qué corregir sin comprobar la contraseña', async (_caso, payload, errores) => {
      const r = await enviar(payload);

      expect(r.statusCode).toBe(400);
      expect(r.headers['content-type']).toContain('application/problem+json');
      expect(r.json()).toEqual({
        type: 'about:blank',
        title: 'Solicitud inválida',
        status: 400,
        instance: URL_ENTRADA,
        errores,
      });
      for (const dato of ['valor-raro', CLAVE, '12345678']) expect(r.body).not.toContain(dato);
      expect(verify).not.toHaveBeenCalled();
      expect(consultas).toEqual([]);
    });

    it('no cuentan como intentos fallidos', async () => {
      const correo = correoDe();
      const invalidos = await estados(10, () => enviar({ correo, contrasena: '' }));

      expect(invalidos).toEqual(repetir(400, 10));
      expect(await estados(5, () => entrar(correo))).toEqual(repetir(401, 5));
    });

    it.each([
      ['corta', 'x'],
      ['sin mayúscula ni símbolo', 'braille2026'],
      ['de 128 emojis', '😀'.repeat(128)],
      ['de 128 letras con la tilde separada', 'ñ'.repeat(128).normalize('NFD')],
    ])('una contraseña %s no es un dato inválido: 401', async (_caso, contrasena) => {
      const r = await enviar({ correo: correoDe(), contrasena });

      expect(r.statusCode).toBe(401);
      expect(r.json()).toEqual(INCORRECTAS);
      expect(verify).toHaveBeenCalledTimes(1);
    });
  });

  describe('correo sin cuenta', () => {
    it('responde el 401 general, sin cookie y sin guardar en caché', async () => {
      const r = await entrar();

      expect(r.statusCode).toBe(401);
      expect(r.headers['content-type']).toContain('application/problem+json');
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.headers).not.toHaveProperty('set-cookie');
      expect(r.json()).toEqual(INCORRECTAS);
    });

    it('calcula Argon2id una vez, contra una huella con los parámetros de las reales', async () => {
      await entrar();

      expect(verify).toHaveBeenCalledTimes(1);
      expect(vi.mocked(verify).mock.calls[0]).toEqual([
        expect.stringMatching(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[\w+/]{22}\$[\w+/]{43}$/),
        CLAVE,
      ]);
      expect(hash).not.toHaveBeenCalled();
    });

    it('no entra aunque la contraseña coincida con la huella de relleno', async () => {
      vi.mocked(verify).mockResolvedValue(true);

      const r = await entrar();

      expect(r.statusCode).toBe(401);
      expect(r.json()).toEqual(INCORRECTAS);
      expect(consultas).toEqual(['usuario']);
    });
  });

  describe('límites de intentos', () => {
    it('después de 5 fallos responde 429 sin calcular Argon2id', async () => {
      expect(await estados(5, entrar)).toEqual(repetir(401, 5));
      vi.mocked(verify).mockClear();
      consultas.length = 0;

      const r = await entrar();

      expect(r.statusCode).toBe(429);
      expect(r.headers['content-type']).toContain('application/problem+json');
      expect(r.headers['retry-after']).toBe('900');
      expect(r.headers).not.toHaveProperty('set-cookie');
      expect(r.json()).toEqual(demasiados('15 minutos'));
      expect(verify).not.toHaveBeenCalled();
      expect(consultas).toEqual([]);
    });

    it('a los 14:59 sigue cerrado y a los 15:00 permite intentar', async () => {
      await entrar();
      tras(5 * MINUTO);
      await estados(4, entrar);

      tras(15 * MINUTO - 1_000);
      const r = await entrar();
      expect(r.statusCode).toBe(429);
      expect(r.headers['retry-after']).toBe('1');
      expect(r.json()).toEqual(demasiados('1 minuto'));

      tras(15 * MINUTO);
      expect(await estados(6, entrar)).toEqual([...repetir(401, 5), 429]);
    });

    it('cuenta como el mismo correo el que cambia en mayúsculas o espacios', async () => {
      const correo = correoDe();
      const formas = [correo, correo.toUpperCase(), ` ${correo} `, correo, correo];
      for (const forma of formas) expect((await entrar(forma)).statusCode).toBe(401);

      expect((await entrar(correo)).statusCode).toBe(429);
    });

    it('20 fallos con un correo desde varias IP cierran ese correo durante 1 hora', async () => {
      const correo = correoDe();
      for (let i = 0; i < 5; i++) {
        const desde = otraIp();
        expect(await estados(4, () => entrar(correo, { desde }))).toEqual(repetir(401, 4));
      }

      const r = await entrar(correo, { desde: otraIp() });
      expect(r.statusCode).toBe(429);
      expect(r.headers['retry-after']).toBe('3600');
      expect(r.json()).toEqual(demasiados('60 minutos'));
      expect((await entrar(correoDe('otro'), { desde: otraIp() })).statusCode).toBe(401);
    });

    it('50 fallos desde una IP con correos distintos cierran esa IP', async () => {
      let n = 0;
      expect(await estados(50, () => entrar(correoDe(++n)))).toEqual(repetir(401, 50));

      const r = await entrar(correoDe('otro'));
      expect(r.statusCode).toBe(429);
      expect(r.json()).toEqual(demasiados('15 minutos'));
      expect((await entrar(correoDe('otro'), { desde: otraIp() })).statusCode).toBe(401);
    });

    it('de 10 entradas simultáneas, 5 reciben 401 y 5 reciben 429', async () => {
      const respuestas = await Promise.all(Array.from({ length: 10 }, () => entrar()));

      const vistos = respuestas.map((r) => r.statusCode).sort();
      expect(vistos).toEqual([...repetir(401, 5), ...repetir(429, 5)]);
      expect(verify).toHaveBeenCalledTimes(5);
    });

    it.each(['x-forwarded-for', 'x-real-ip', 'forwarded'])(
      'no cree en %s: otra dirección no abre más intentos',
      async (cabecera) => {
        let n = 0;
        const conOtra = () => {
          const direccion = `198.51.100.${++n}`;
          const valor = cabecera === 'forwarded' ? `for=${direccion}` : direccion;
          return entrar(undefined, { headers: { [cabecera]: valor } });
        };

        expect(await estados(6, conOtra)).toEqual([...repetir(401, 5), 429]);
      },
    );

    it('un error de la base no cuenta como intento fallido', async () => {
      const caida = await crearApp({ baseResponde: false, registro });
      try {
        const vistos = await estados(7, () => entrar(undefined, { en: caida }));

        expect(vistos).toEqual(repetir(500, 7));
      } finally {
        await caida.close();
      }
    });
  });

  describe('peticiones de otro origen', () => {
    it('responde 403 antes de calcular Argon2id y sin contar como intento', async () => {
      const ajena = {
        headers: {
          origin: 'http://ajeno.test',
          'sec-fetch-site': 'cross-site',
          cookie: '__Host-sesion_acceso=token-anterior',
        },
      };
      const r = await entrar(undefined, ajena);

      expect(r.statusCode).toBe(403);
      expect(r.json()).toEqual(
        problema(
          403,
          'Sin permiso',
          'La petición viene de un sitio no autorizado. Abra el sitio oficial y repita la acción desde allí.',
        ),
      );
      expect(r.headers).not.toHaveProperty('set-cookie');
      expect(await estados(9, () => entrar(undefined, ajena))).toEqual(repetir(403, 9));
      expect(verify).not.toHaveBeenCalled();
      expect(consultas).toEqual([]);
      expect(await estados(6, entrar)).toEqual([...repetir(401, 5), 429]);
    });

    it('CORS deja que el sitio lea Retry-After', async () => {
      const headers = { origin: SITIO, 'sec-fetch-site': 'same-site' };
      await estados(5, () => entrar(undefined, { headers }));
      const r = await entrar(undefined, { headers });

      expect(r.statusCode).toBe(429);
      expect(r.headers).toMatchObject({
        'access-control-allow-origin': SITIO,
        'access-control-expose-headers': 'Retry-After',
        'retry-after': '900',
      });
    });
  });

  describe('límite de peticiones públicas', () => {
    const pedir = (method: 'GET' | 'DELETE', url: string, desde = ip) =>
      app.inject({ method, url, remoteAddress: desde });

    it('la petición 121 en un minuto a una operación recibe 429', async () => {
      const salud = () => pedir('GET', '/v1/salud');
      expect(await estados(120, salud)).toEqual(repetir(200, 120));
      tras(20_000);

      const r = await salud();
      expect(r.statusCode).toBe(429);
      expect(r.headers['retry-after']).toBe('40');
      expect(r.json()).toEqual({
        ...problema(429, 'Demasiadas solicitudes', DEMASIADAS),
        instance: '/v1/salud',
      });

      expect((await pedir('DELETE', URL_ENTRADA)).statusCode).toBe(204);
      expect((await pedir('GET', '/v1/salud', otraIp())).statusCode).toBe(200);
      tras(MINUTO);
      expect((await salud()).statusCode).toBe(200);
    });

    it('la entrada también cuenta, aunque los datos sean inválidos', async () => {
      expect(await estados(120, () => enviar({}))).toEqual(repetir(400, 120));

      const r = await entrar();
      expect(r.statusCode).toBe(429);
      expect(r.headers['retry-after']).toBe('60');
      expect(r.json()).toEqual(problema(429, 'Demasiadas solicitudes', DEMASIADAS));
      expect(verify).not.toHaveBeenCalled();
    });

    it('las operaciones con sesión no cuentan', async () => {
      expect(await estados(130, () => pedir('GET', URL_ENTRADA))).toEqual(repetir(401, 130));
    });
  });

  it('el contrato describe la entrada y el 429 de las operaciones públicas', async () => {
    const { paths, components } = (await app.inject({ method: 'GET', url: '/docs-json' })).json();
    const { requestBody, responses } = paths[URL_ENTRADA].post;

    expect(requestBody).toMatchObject({
      required: true,
      content: { 'application/json': { schema: { $ref: '#/components/schemas/DatosDeEntrada' } } },
    });
    expect(components.schemas.DatosDeEntrada).toMatchObject({
      type: 'object',
      properties: { correo: { type: 'string' }, contrasena: { type: 'string' } },
      required: ['correo', 'contrasena'],
      additionalProperties: false,
    });
    expect(Object.keys(responses).sort()).toEqual(['201', '400', '401', '403', '429']);
    expect(responses['201'].content['application/json'].schema).toEqual({
      $ref: '#/components/schemas/EstadoSesionAcceso',
    });
    for (const operacion of [
      paths[URL_ENTRADA].post,
      paths[URL_ENTRADA].delete,
      paths['/v1/salud'].get,
    ])
      expect(operacion.responses['429'].headers).toHaveProperty('Retry-After');
    expect(paths[URL_ENTRADA].get.responses).not.toHaveProperty('429');
  });
});
