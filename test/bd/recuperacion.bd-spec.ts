import { createHash, randomUUID } from 'node:crypto';
import { GoneException, UnauthorizedException } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { hash } from '@node-rs/argon2';
import { inject, vi } from 'vitest';
import { ROLES } from '../../src/carga-inicial/catalogo.js';
import type { NombreRol } from '../../src/comun/roles.js';
import type { Configuracion } from '../../src/config/configuracion.js';
import type { Prisma } from '../../src/generated/prisma/client.js';
import { CorreoService, type Correo } from '../../src/identidad/correo.service.js';
import { crearHuella } from '../../src/identidad/credenciales.js';
import { EnlacesService } from '../../src/identidad/enlaces.service.js';
import { EntradaService } from '../../src/identidad/entrada.service.js';
import { LimitesService } from '../../src/identidad/limites.service.js';
import { RecuperacionService } from '../../src/identidad/recuperacion.service.js';
import { SesionesService } from '../../src/identidad/sesiones.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { aplazada } from '../soporte/aplazada.js';
import { crearApp } from '../soporte/crear-app.js';
import { enCarrera } from './soporte/carrera.js';

// La recuperación completa sobre `braille_pruebas_api`, con Argon2id real. Guarda filas: cada prueba crea
// sus personas y usa su propia dirección, porque los contadores duran lo que dura la API.
vi.mock('@node-rs/argon2', async (original) => {
  const real = await original<typeof import('@node-rs/argon2')>();
  return { ...real, hash: vi.fn(real.hash) };
});

type Tx = Prisma.TransactionClient;

const CLAVE = 'Clave-anterior-1';
const NUEVA = ' Ñandú nueva-2 ';
const OTRA_NUEVA = 'Clave-distinta-3';
const SOLICITUD = '/v1/recuperacion-contrasena';
const CAMBIO = '/v1/recuperacion-contrasena/cambio';
const HORA = 60 * 60_000;
const NO_SIRVE = {
  type: 'about:blank',
  title: 'Ya no disponible',
  status: 410,
  detail: 'Este enlace ya no sirve. Pida uno nuevo.',
  instance: CAMBIO,
};

describe('Recuperación con PostgreSQL (RF-56, RN-13, ADR-0021, sección 7)', () => {
  let app: NestFastifyApplication;
  let db: PrismaService;
  let sesiones: SesionesService;
  let enlaces: EnlacesService;
  let recuperacion: RecuperacionService;
  let huella: string;
  const registro: string[] = [];
  const enviados: Correo[] = [];
  /** Datos que ninguna prueba puede dejar en el registro. */
  const secretos = new Set<string>();
  let direcciones = 0;
  let ip: string;

  beforeAll(async () => {
    db = new PrismaService({ urlBaseDeDatos: inject('urlBaseDePruebasApi') } as Configuracion);
    vi.stubEnv('ORIGENES_WEB', 'https://sitio.ejemplo.test, https://otro.ejemplo.test');
    app = await crearApp({ base: db, registro });
    vi.unstubAllEnvs();
    sesiones = app.get(SesionesService, { strict: false });
    enlaces = app.get(EnlacesService, { strict: false });
    recuperacion = app.get(RecuperacionService, { strict: false });
    huella = await crearHuella(CLAVE);
  });
  afterAll(() => app?.close());
  beforeEach(() => {
    registro.length = enviados.length = 0;
    secretos.clear();
    for (const dato of [CLAVE, NUEVA.trim(), OTRA_NUEVA, '203.0.113.', '@ejemplo.test'])
      secretos.add(dato);
    ip = otraIp();
    vi.mocked(hash).mockClear();
    vi.spyOn(app.get(CorreoService, { strict: false }), 'enviar').mockImplementation((correo) => {
      enviados.push(correo);
      return Promise.resolve();
    });
  });
  afterEach(async () => {
    await recuperacion.terminarEnvios();
    vi.restoreAllMocks();
    vi.useRealTimers();
    // Caso 128.
    for (const dato of secretos) expect(registro.join('\n')).not.toContain(dato);
  });

  const otraIp = () => `203.0.113.${++direcciones}`;
  const nuevoCorreo = () => `${randomUUID()}@ejemplo.test`;

  async function crearCuenta(
    roles: NombreRol[] = ['TUTOR'],
    cambios: Partial<Prisma.UsuarioCreateInput> = {},
  ) {
    const correo = nuevoCorreo();
    const ahora = new Date();
    const { id } = await db.usuario.create({
      data: {
        nombreOSeudonimo: 'Ana',
        correo,
        contrasenaHash: huella,
        esMenorEdad: false,
        estadoCuenta: 'ACTIVA',
        fechaRegistro: ahora,
        roles: {
          create: roles.map((rol) => ({
            rolId: ROLES.find((r) => r.nombre === rol.toLowerCase())!.id,
            fechaAsignacion: ahora,
          })),
        },
        ...cambios,
      },
    });
    return { id, correo };
  }

  const enviar = (url: string, payload: object, headers: Record<string, string> = {}, desde = ip) =>
    app.inject({ method: 'POST', url, remoteAddress: desde, payload, headers });
  const pedir = (correo: string, headers?: Record<string, string>) =>
    enviar(SOLICITUD, { correo }, headers);
  const cambiar = (token: string, contrasena = NUEVA, desde?: string) =>
    enviar(CAMBIO, { token, contrasena }, {}, desde);
  const entrar = (correo: string, contrasena: string, desde?: string) =>
    enviar('/v1/sesion-acceso', { correo, contrasena }, {}, desde);

  /** El token viaja solo en el correo. */
  function tokenDelCorreo(): string {
    const token = /#([\w-]{43})\./.exec(enviados.at(-1)?.texto ?? '')?.[1];
    if (!token) throw new Error('No llegó un enlace.');
    secretos.add(token);
    return token;
  }
  async function pedirEnlace(correo: string): Promise<string> {
    expect((await pedir(correo)).statusCode).toBe(202);
    await recuperacion.terminarEnvios();
    return tokenDelCorreo();
  }
  async function emitir(usuarioId: string, duracion = HORA): Promise<string> {
    const token = await enlaces.emitir(db, { usuarioId, duracion });
    secretos.add(token);
    return token;
  }
  /** Una sesión abierta con contraseña o con código, sin pasar por la entrada. */
  async function abrirSesion(usuarioId: string, medio: 'CONTRASENA' | 'CODIGO' = 'CONTRASENA') {
    const token = await sesiones.abrir(db, { usuarioId, medio });
    secretos.add(token!);
    return token!;
  }
  const sirve = async (token: string) => (await sesiones.buscar(token)) !== undefined;
  const enlacesDe = (usuarioId: string) =>
    db.tokenRecuperacion.findMany({ where: { usuarioId }, orderBy: { creadoEn: 'asc' } });
  const huellaDe = async (id: string) =>
    (await db.usuario.findUniqueOrThrow({ where: { id } })).contrasenaHash;
  /** Lo que no debe cambiar cuando un uso falla. */
  const estadoDe = async (id: string) => ({
    usuario: await db.usuario.findUniqueOrThrow({ where: { id } }),
    enlaces: await enlacesDe(id),
    sesiones: await db.sesionAcceso.findMany({ where: { usuarioId: id } }),
  });

  describe('pedir el enlace', () => {
    it.each([[['TUTOR']], [['ADMINISTRADOR']], [['TUTOR', 'ADMINISTRADOR']]] as [NombreRol[]][])(
      'caso 101: una persona con %j recibe un enlace de 1 hora',
      async (roles) => {
        const { id, correo } = await crearCuenta(roles);

        const token = await pedirEnlace(` ${correo.toUpperCase()} `);

        const [enlace, ...otros] = await enlacesDe(id);
        expect(otros).toEqual([]);
        expect(enlace).toMatchObject({ proposito: 'RECUPERAR_CONTRASENA', usadoEn: null });
        expect(enlace!.expiraEn.getTime() - enlace!.creadoEn.getTime()).toBe(HORA);
        expect(Math.abs(Date.now() - enlace!.creadoEn.getTime())).toBeLessThan(30_000);
        expect(enviados).toEqual([
          {
            para: correo,
            asunto: 'Cree una contraseña nueva',
            texto:
              'Recibimos una solicitud para cambiar su contraseña. Abra este enlace para crear una ' +
              `nueva: https://sitio.ejemplo.test/crear-contrasena#${token}. Sirve una sola vez, ` +
              'durante 1 hora. Si no la pidió, no haga nada: su contraseña sigue igual.',
          },
        ]);
      },
    );

    it.each<[string, () => Promise<{ id?: string; correo: string }>]>([
      ['un correo inexistente', () => Promise.resolve({ correo: nuevoCorreo() })],
      ['una cuenta solo de estudiante', () => crearCuenta(['ESTUDIANTE'])],
      ['una cuenta sin roles', () => crearCuenta([])],
      [
        'una cuenta pendiente',
        () => crearCuenta(['TUTOR'], { estadoCuenta: 'PENDIENTE_APROBACION' }),
      ],
      [
        'una cuenta suprimida',
        async () => {
          const cuenta = await crearCuenta();
          await suprimir(db, cuenta.id);
          return cuenta;
        },
      ],
    ])('caso 102: %s recibe el mismo 202 y nada más', async (_caso, preparar) => {
      const { id, correo } = await preparar();
      const conCuenta = await pedir((await crearCuenta()).correo);
      await recuperacion.terminarEnvios();
      enviados.length = 0;

      const r = await pedir(correo);
      await recuperacion.terminarEnvios();

      expect([r.statusCode, r.body]).toEqual([202, conCuenta.body]);
      const sinFecha = (headers: typeof r.headers) => ({ ...headers, date: undefined });
      expect(sinFecha(r.headers)).toEqual(sinFecha(conCuenta.headers));
      expect(enviados).toEqual([]);
      if (id) expect(await enlacesDe(id)).toEqual([]);
    });

    it('caso 103: responde sin esperar la búsqueda ni el envío', async () => {
      const { id, correo } = await crearCuenta();
      const envio = aplazada();
      const enviando = aplazada();
      vi.spyOn(app.get(CorreoService, { strict: false }), 'enviar').mockImplementation(() => {
        enviando.resolver();
        return envio.promesa;
      });

      // Con la cuenta bloqueada, la búsqueda no puede terminar.
      const estado = await db.$transaction(async (tx) => {
        await bloquear(tx, id);
        return (await pedir(correo)).statusCode;
      });
      expect(estado).toBe(202);

      await enviando.promesa;
      expect((await pedir(correo)).statusCode).toBe(202);
      envio.resolver();
    });

    it('caso 104: guarda solo la huella del token', async () => {
      const { id, correo } = await crearCuenta();

      const token = await pedirEnlace(correo);

      const [enlace] = await enlacesDe(id);
      expect(enlace!.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
      expect(JSON.stringify(enlace)).not.toContain(token);
      expect(await pedirEnlace(correo)).not.toBe(token);
    });

    it('caso 105: el enlace no usa las cabeceras de la petición', async () => {
      const { correo } = await crearCuenta();

      await pedir(correo, {
        host: 'ajeno.test',
        origin: 'https://otro.ejemplo.test',
        referer: 'https://ajeno.test/',
        forwarded: 'host=ajeno.test',
        'x-forwarded-host': 'ajeno.test',
      });
      await recuperacion.terminarEnvios();

      const token = tokenDelCorreo();
      expect(enviados[0]!.texto).toContain(
        ` https://sitio.ejemplo.test/crear-contrasena#${token}. `,
      );
      expect(enviados[0]!.texto).not.toMatch(/ajeno|otro\.ejemplo/);
    });

    it('caso 106: quien todavía no tiene contraseña crea la primera', async () => {
      const { correo } = await crearCuenta(['TUTOR'], { contrasenaHash: null });

      const token = await pedirEnlace(correo);

      expect((await cambiar(token)).statusCode).toBe(204);
      expect((await entrar(correo, NUEVA)).statusCode).toBe(201);
    });

    it.each([
      ['el primero', 0],
      ['el segundo', 1],
    ])('caso 107: de dos enlaces sirve %s, y después ninguno', async (_caso, cual) => {
      const { correo } = await crearCuenta();
      const tokens = [await pedirEnlace(correo), await pedirEnlace(correo)];

      expect((await cambiar(tokens[cual]!)).statusCode).toBe(204);
      for (const token of tokens) expect((await cambiar(token)).json()).toEqual(NO_SIRVE);
    });

    it('caso 108: si falla el envío, queda en el registro sin el correo ni el token', async () => {
      const { correo } = await crearCuenta();
      vi.spyOn(app.get(CorreoService, { strict: false }), 'enviar').mockImplementation((c) => {
        enviados.push(c);
        return Promise.reject(new Error(`Falló ${c.para}: ${c.texto}`));
      });

      const r = await pedir(correo);
      await recuperacion.terminarEnvios();

      tokenDelCorreo();
      expect(r.statusCode).toBe(202);
      expect(registro.join('\n')).toContain('No se pudo enviar un enlace de recuperación');
    });
  });

  describe('usar el enlace', () => {
    it('caso 111: cambia la huella e invalida todos los enlaces de la cuenta', async () => {
      const [una, otra] = [await crearCuenta(), await crearCuenta()];
      const token = await emitir(una.id);
      await emitir(una.id);
      await emitir(otra.id);

      const r = await cambiar(token);

      expect([r.statusCode, r.body]).toEqual([204, '']);
      expect(r.headers['cache-control']).toBe('no-store');
      expect(await huellaDe(una.id)).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
      expect(await huellaDe(una.id)).not.toBe(huella);
      expect((await enlacesDe(una.id)).map((e) => e.usadoEn)).toEqual([
        expect.any(Date),
        expect.any(Date),
      ]);
      expect(await huellaDe(otra.id)).toBe(huella);
      expect((await enlacesDe(otra.id)).map((e) => e.usadoEn)).toEqual([null]);
    });

    it('caso 112: la contraseña anterior ya no entra, la nueva sí, y no abre una sesión', async () => {
      const { id, correo } = await crearCuenta();

      const r = await cambiar(await emitir(id));

      expect(r.headers).not.toHaveProperty('set-cookie');
      expect(await db.sesionAcceso.count({ where: { usuarioId: id } })).toBe(0);
      expect((await entrar(correo, CLAVE)).statusCode).toBe(401);
      expect((await entrar(correo, NUEVA)).statusCode).toBe(201);
    });

    it('caso 113: cierra las sesiones abiertas con contraseña, y solo esas', async () => {
      const { id } = await crearCuenta(['TUTOR', 'ESTUDIANTE']);
      const otra = await crearCuenta();
      const propias = [await abrirSesion(id), await abrirSesion(id)];
      const siguen = [await abrirSesion(id, 'CODIGO'), await abrirSesion(otra.id)];

      expect((await cambiar(await emitir(id))).statusCode).toBe(204);

      expect(await Promise.all([...propias, ...siguen].map(sirve))).toEqual([
        false,
        false,
        true,
        true,
      ]);
    });

    it.each<[string, (id: string) => Promise<string>]>([
      ['inexistente', () => Promise.resolve('A'.repeat(43))],
      [
        'vencido',
        async (id) => {
          const antes = new Date(Date.now() - 2 * HORA);
          return enlaces.emitir(db, { usuarioId: id, duracion: HORA }, antes);
        },
      ],
      [
        'ya usado',
        async (id) => {
          const token = await emitir(id);
          await db.tokenRecuperacion.updateMany({
            where: { usuarioId: id },
            data: { usadoEn: new Date() },
          });
          return token;
        },
      ],
      [
        'de otro propósito',
        async (id) => {
          const token = await emitir(id);
          await db.tokenRecuperacion.updateMany({
            where: { usuarioId: id },
            data: { proposito: 'RECUPERAR_CODIGO' },
          });
          return token;
        },
      ],
      [
        'de una cuenta que ya no está activa (caso 117)',
        async (id) => {
          const token = await emitir(id);
          await db.usuario.update({
            where: { id },
            data: { estadoCuenta: 'PENDIENTE_APROBACION' },
          });
          return token;
        },
      ],
      [
        'de una cuenta que perdió el rol (caso 117)',
        async (id) => {
          const token = await emitir(id);
          const estudiante = ROLES.find((r) => r.nombre === 'estudiante')!.id;
          await db.usuarioRol.updateMany({
            where: { usuarioId: id },
            data: { rolId: estudiante },
          });
          return token;
        },
      ],
    ])('caso 114: un enlace %s recibe 410, sin cambios ni Argon2id', async (_caso, preparar) => {
      const { id } = await crearCuenta();
      await abrirSesion(id);
      const token = await preparar(id);
      secretos.add(token);
      const antes = await estadoDe(id);

      const r = await cambiar(token);

      expect(r.statusCode).toBe(410);
      expect(r.json()).toEqual(NO_SIRVE);
      expect(hash).not.toHaveBeenCalled();
      expect(await estadoDe(id)).toEqual(antes);
    });

    it.each([
      ['1 hora', HORA],
      ['24 horas', 24 * HORA],
    ])('caso 115: uno de %s sirve hasta 1 segundo antes', async (_caso, duracion) => {
      const inicio = Date.now();
      vi.useFakeTimers({ toFake: ['Date'], now: inicio });
      const tokens: string[] = [];
      for (let i = 0; i < 2; i++) tokens.push(await emitir((await crearCuenta()).id, duracion));

      vi.setSystemTime(inicio + duracion - 1_000);
      expect((await cambiar(tokens[0]!)).statusCode).toBe(204);
      vi.setSystemTime(inicio + duracion);
      expect((await cambiar(tokens[1]!)).json()).toEqual(NO_SIRVE);
    });

    it('caso 116: una contraseña que no cumple la regla no gasta el enlace', async () => {
      const { id } = await crearCuenta();
      const token = await emitir(id);
      const antes = await estadoDe(id);

      const r = await cambiar(token, 'corta');

      expect(r.statusCode).toBe(400);
      expect(r.json().errores).toHaveLength(3);
      expect(await estadoDe(id)).toEqual(antes);
      expect((await cambiar(token)).statusCode).toBe(204);
    });

    it.each<[string, () => void]>([
      [
        'al cerrar las sesiones',
        () => {
          const cerrarDeVerdad = sesiones.cerrarTodas.bind(sesiones);
          vi.spyOn(sesiones, 'cerrarTodas').mockImplementationOnce(async (...datos) => {
            await cerrarDeVerdad(...datos);
            throw new Error(`Falló ${NUEVA}`);
          });
        },
      ],
      [
        'al comprobar otra vez el enlace',
        () => {
          const buscarDeVerdad = enlaces.buscar.bind(enlaces);
          vi.spyOn(enlaces, 'buscar')
            .mockImplementationOnce(buscarDeVerdad)
            .mockRejectedValueOnce(new Error(`Falló ${NUEVA}`));
        },
      ],
    ])('caso 121: si la base falla %s, responde 500 y no cambia nada', async (_caso, preparar) => {
      const { id, correo } = await crearCuenta();
      const sesion = await abrirSesion(id);
      const token = await emitir(id);
      const antes = await estadoDe(id);
      preparar();

      const r = await cambiar(token);

      expect(r.statusCode).toBe(500);
      expect(r.json()).toEqual({
        type: 'about:blank',
        title: 'Error interno',
        status: 500,
        instance: CAMBIO,
      });
      expect(await estadoDe(id)).toEqual(antes);
      expect(await sirve(sesion)).toBe(true);
      expect((await entrar(correo, CLAVE)).statusCode).toBe(201);
      expect((await cambiar(token)).statusCode).toBe(204);
    });
  });

  describe('límites', () => {
    it('caso 122: una cuenta que existe tiene el mismo límite de solicitudes', async () => {
      const { id, correo } = await crearCuenta();
      for (let i = 0; i < 3; i++) await pedirEnlace(correo);

      const r = await pedir(correo);
      await recuperacion.terminarEnvios();

      expect(r.statusCode).toBe(429);
      expect(Number(r.headers['retry-after'])).toBeGreaterThan(3_500);
      expect(enviados).toHaveLength(3);
      expect(await enlacesDe(id)).toHaveLength(3);
    });

    it('caso 124: después de 20 enlaces inválidos, uno bueno recibe 429 y no se gasta', async () => {
      const { id } = await crearCuenta();
      const token = await emitir(id);
      const vistos = new Set<number>();
      for (let i = 0; i < 20; i++) vistos.add((await cambiar('A'.repeat(43))).statusCode);
      expect([...vistos]).toEqual([410]);

      const r = await cambiar(token);

      expect(r.statusCode).toBe(429);
      expect(Number(r.headers['retry-after'])).toBeGreaterThan(3_500);
      expect(hash).not.toHaveBeenCalled();
      expect((await cambiar(token, NUEVA, otraIp())).statusCode).toBe(204);
    });

    it('caso 126: el cambio borra los fallos de entrada de ese correo, desde cualquier IP', async () => {
      const { id, correo } = await crearCuenta();
      const casa = otraIp();
      const direccionesUsadas = [casa, otraIp(), otraIp(), otraIp()];
      for (const desde of direccionesUsadas)
        for (let i = 0; i < 5; i++) await entrar(correo, 'Clave-errada-9', desde);
      expect((await entrar(correo, CLAVE, otraIp())).statusCode).toBe(429);

      expect((await cambiar(await emitir(id))).statusCode).toBe(204);

      expect((await entrar(correo, NUEVA, casa)).statusCode).toBe(201);
      expect((await entrar(correo, NUEVA, otraIp())).statusCode).toBe(201);
    });

    it('caso 126: un cambio fallido no borra los fallos', async () => {
      const { correo } = await crearCuenta();
      for (let i = 0; i < 5; i++) await entrar(correo, 'Clave-errada-9');

      expect((await cambiar('A'.repeat(43))).statusCode).toBe(410);

      expect((await entrar(correo, CLAVE)).statusCode).toBe(429);
    });
  });

  // El código real, dentro de la transacción que controla `enCarrera`.
  describe('carreras', () => {
    const limites = new LimitesService();
    afterAll(() => limites.onModuleDestroy());

    const baseEn = (tx: Tx) =>
      new Proxy(tx, {
        get: (cliente, nombre) =>
          nombre === '$transaction'
            ? (trabajo: (tx: Tx) => Promise<unknown>) => trabajo(tx)
            : Reflect.get(cliente, nombre),
      }) as PrismaService;
    const recuperacionEn = (tx: Tx) =>
      new RecuperacionService(
        baseEn(tx),
        enlaces,
        sesiones,
        limites,
        app.get(CorreoService, { strict: false }),
      );
    const cambiarEn = (tx: Tx, token: string, contrasena = NUEVA) =>
      recuperacionEn(tx).cambiar({ token, contrasena }, ip);
    const entrarEn = (tx: Tx, correo: string) =>
      new EntradaService(baseEn(tx), sesiones, limites).entrar({ correo, contrasena: CLAVE }, ip);

    it.each([
      ['caso 118: dos usos del mismo enlace', true],
      ['caso 119: dos enlaces de la misma cuenta', false],
    ])('%s: uno cambia la contraseña y el otro recibe 410', async (_caso, elMismo) => {
      const { id, correo } = await crearCuenta();
      const primero = await emitir(id);
      const segundo = elMismo ? primero : await emitir(id);

      await expect(
        enCarrera(
          db,
          (tx) => cambiarEn(tx, primero),
          (tx) => cambiarEn(tx, segundo, OTRA_NUEVA),
        ),
      ).rejects.toBeInstanceOf(GoneException);

      // La segunda sí pasó la primera comprobación.
      expect(hash).toHaveBeenCalledTimes(2);
      expect((await entrar(correo, OTRA_NUEVA)).statusCode).toBe(401);
      expect((await entrar(correo, NUEVA)).statusCode).toBe(201);
    });

    it('casos 118 y 119: por la API, solo uno de cinco usos recibe 204', async () => {
      const { id } = await crearCuenta();
      const tokens = [await emitir(id), await emitir(id)];

      const respuestas = await Promise.all([0, 1, 0, 1, 0].map((cual) => cambiar(tokens[cual]!)));

      expect(respuestas.map((r) => r.statusCode).sort()).toEqual([204, 410, 410, 410, 410]);
    });

    it('caso 120: si el cambio queda primero, la entrada con la anterior recibe 401', async () => {
      const { id, correo } = await crearCuenta();
      const token = await emitir(id);

      await expect(
        enCarrera(
          db,
          (tx) => cambiarEn(tx, token),
          (tx) => entrarEn(tx, correo),
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      expect(await db.sesionAcceso.count({ where: { usuarioId: id } })).toBe(0);
      expect((await entrar(correo, NUEVA)).statusCode).toBe(201);
    });

    it('caso 120: si la entrada queda primero, el cambio espera y borra su sesión', async () => {
      const { id, correo } = await crearCuenta();
      const token = await emitir(id);
      let sesion = '';

      await enCarrera(
        db,
        async (tx) => void ({ token: sesion } = await entrarEn(tx, correo)),
        (tx) => cambiarEn(tx, token),
      );

      expect(sesion).toMatch(/^[\w-]{43}$/);
      secretos.add(sesion);
      expect(await sirve(sesion)).toBe(false);
      expect((await entrar(correo, CLAVE)).statusCode).toBe(401);
    });

    const CAMBIOS_DE_LA_CUENTA: [string, (tx: Tx, id: string) => Promise<unknown>][] = [
      [
        'deja de estar activa',
        (tx, id) =>
          tx.usuario.update({ where: { id }, data: { estadoCuenta: 'PENDIENTE_APROBACION' } }),
      ],
      ['pierde el rol', (tx, id) => tx.usuarioRol.deleteMany({ where: { usuarioId: id } })],
      ['se suprime', (tx, id) => suprimir(tx, id)],
    ];

    it.each(CAMBIOS_DE_LA_CUENTA)(
      'caso 117: si la cuenta %s mientras se calcula la huella, recibe 410',
      async (_caso, alterar) => {
        const { id } = await crearCuenta();
        const token = await emitir(id);

        await expect(
          enCarrera(
            db,
            async (tx) => {
              await bloquear(tx, id);
              await alterar(tx, id);
            },
            (tx) => cambiarEn(tx, token),
          ),
        ).rejects.toBeInstanceOf(GoneException);

        expect(hash).toHaveBeenCalledTimes(1);
        expect((await enlacesDe(id)).map((e) => e.usadoEn)).toEqual([null]);
        expect([huella, null]).toContain(await huellaDe(id));
      },
    );

    it('caso 115: si el enlace vence mientras espera, recibe 410', async () => {
      const inicio = Date.now();
      vi.useFakeTimers({ toFake: ['Date'], now: inicio });
      const { id } = await crearCuenta();
      const token = await emitir(id);
      vi.setSystemTime(inicio + HORA - 1);

      await expect(
        enCarrera(
          db,
          (tx) => bloquear(tx, id),
          (tx) => {
            // El plazo se cumple durante la espera: la hora cambia cuando el bloqueo termina.
            const conEspera = new Proxy(tx, {
              get: (cliente, nombre) =>
                nombre === '$queryRaw'
                  ? async (...consulta: Parameters<Tx['$queryRaw']>) => {
                      const filas = await cliente.$queryRaw(...consulta);
                      vi.setSystemTime(inicio + HORA);
                      return filas;
                    }
                  : Reflect.get(cliente, nombre),
            });
            return cambiarEn(conEspera, token);
          },
        ),
      ).rejects.toBeInstanceOf(GoneException);
    });

    it.each(CAMBIOS_DE_LA_CUENTA)(
      'caso 102: si la cuenta %s mientras se busca, no se crea el enlace',
      async (_caso, alterar) => {
        const { id, correo } = await crearCuenta();

        await enCarrera(
          db,
          async (tx) => {
            await bloquear(tx, id);
            await alterar(tx, id);
          },
          async (tx) => {
            const servicio = recuperacionEn(tx);
            servicio.solicitar(correo, ip);
            await servicio.terminarEnvios();
          },
        );

        expect(await enlacesDe(id)).toEqual([]);
        expect(enviados).toEqual([]);
        expect(registro).toEqual([]);
      },
    );
  });
});

const bloquear = (tx: Tx, usuarioId: string) =>
  tx.$queryRaw`SELECT id FROM "Usuario" WHERE id = ${usuarioId}::uuid FOR UPDATE`;

const suprimir = (tx: Tx, id: string) =>
  tx.usuario.update({
    where: { id },
    data: {
      nombreOSeudonimo: 'Cuenta suprimida',
      correo: null,
      contrasenaHash: null,
      estadoCuenta: 'ELIMINADA_O_ANONIMIZADA',
    },
  });
