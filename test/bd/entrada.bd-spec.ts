import { randomUUID } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { verify } from '@node-rs/argon2';
import { inject, vi } from 'vitest';
import { ROLES } from '../../src/carga-inicial/catalogo.js';
import type { NombreRol } from '../../src/comun/roles.js';
import type { Configuracion } from '../../src/config/configuracion.js';
import type { Prisma } from '../../src/generated/prisma/client.js';
import { crearHuella } from '../../src/identidad/credenciales.js';
import { EntradaService } from '../../src/identidad/entrada.service.js';
import { LimitesService } from '../../src/identidad/limites.service.js';
import { SesionesService } from '../../src/identidad/sesiones.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { crearApp } from '../soporte/crear-app.js';
import { enCarrera } from './soporte/carrera.js';

// La entrada completa sobre `braille_pruebas_api`, con Argon2id real. Guarda filas: cada prueba crea sus
// personas y usa su propia dirección, porque los contadores duran lo que dura la API.
vi.mock('@node-rs/argon2', async (original) => {
  const real = await original<typeof import('@node-rs/argon2')>();
  return { ...real, verify: vi.fn(real.verify) };
});

type Tx = Prisma.TransactionClient;

const CLAVE = ' Ñandú segura-1 ';
const OTRA_CLAVE = 'Clave-nueva-2';
const URL_ENTRADA = '/v1/sesion-acceso';
const MINUTO = 60_000;
const INCORRECTAS = {
  type: 'about:blank',
  title: 'No autenticado',
  status: 401,
  detail: 'El correo o la contraseña no son correctos. Revise los datos y vuelva a intentarlo.',
  instance: URL_ENTRADA,
};

describe('Entrada con PostgreSQL (RF-56, ADR-0021, sección 6)', () => {
  let app: NestFastifyApplication;
  let db: PrismaService;
  let sesiones: SesionesService;
  let huella: string;
  let otraHuella: string;
  const registro: string[] = [];
  /** Datos que ninguna prueba puede dejar en el registro. */
  const secretos = new Set<string>();
  let direcciones = 0;
  let ip: string;

  beforeAll(async () => {
    db = new PrismaService({ urlBaseDeDatos: inject('urlBaseDePruebasApi') } as Configuracion);
    app = await crearApp({ base: db, registro });
    sesiones = app.get(SesionesService, { strict: false });
    [huella, otraHuella] = await Promise.all([crearHuella(CLAVE), crearHuella(OTRA_CLAVE)]);
  });
  afterAll(() => app?.close());
  beforeEach(() => {
    registro.length = 0;
    secretos.clear();
    for (const dato of [CLAVE.trim(), OTRA_CLAVE, '203.0.113.', '@ejemplo.test'])
      secretos.add(dato);
    ip = `203.0.113.${++direcciones}`;
    vi.mocked(verify).mockClear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    // Caso 98.
    for (const dato of secretos) expect(registro.join('\n')).not.toContain(dato);
  });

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

  interface Peticion {
    contrasena?: string;
    token?: string;
  }
  const entrar = (correo: string, { contrasena = CLAVE, token }: Peticion = {}) =>
    app.inject({
      method: 'POST',
      url: URL_ENTRADA,
      remoteAddress: ip,
      payload: { correo, contrasena },
      ...(token && { headers: { cookie: `__Host-sesion_acceso=${token}` } }),
    });
  type Respuesta = Awaited<ReturnType<typeof entrar>>;

  function tokenDe(r: Respuesta): string {
    const token = /^__Host-sesion_acceso=([\w-]{43}); /.exec(String(r.headers['set-cookie']))?.[1];
    if (!token) throw new Error(`Sin cookie de sesión: ${r.statusCode}`);
    secretos.add(token);
    return token;
  }
  const abrir = async (correo: string, token?: string) =>
    tokenDe(await entrar(correo, token ? { token } : {}));
  const consultar = (token: string) =>
    app.inject({
      method: 'GET',
      url: URL_ENTRADA,
      headers: { cookie: `__Host-sesion_acceso=${token}` },
    });
  const sirve = async (token: string) => (await consultar(token)).statusCode === 200;
  const contarSesiones = (usuarioId: string) => db.sesionAcceso.count({ where: { usuarioId } });

  describe('datos correctos', () => {
    it.each([[['TUTOR']], [['ADMINISTRADOR']], [['TUTOR', 'ADMINISTRADOR']]] as [NombreRol[]][])(
      'una persona con %j recibe su sesión',
      async (roles) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const { id, correo } = await crearCuenta(roles);

        const r = await entrar(correo);

        const token = tokenDe(r);
        expect(r.statusCode).toBe(201);
        expect(r.headers['set-cookie']).toBe(
          `__Host-sesion_acceso=${token}; Path=/; HttpOnly; Secure; SameSite=Lax`,
        );
        expect(r.headers['cache-control']).toBe('no-store');
        expect(r.body).not.toContain(token);
        expect(r.json()).toEqual({
          usuario: { id, nombre: 'Ana' },
          roles,
          segundosParaInactividad: 3600,
          segundosParaLimite: 86_400,
        });
        expect((await consultar(token)).json()).toMatchObject({ usuario: { id }, roles });
        expect(await db.sesionAcceso.findMany({ where: { usuarioId: id } })).toMatchObject([
          { medio: 'CONTRASENA' },
        ]);
      },
    );

    it('quien también es estudiante entra solo con sus otros roles', async () => {
      const { correo } = await crearCuenta(['ESTUDIANTE', 'TUTOR']);

      expect((await entrar(correo)).json().roles).toEqual(['TUTOR']);
    });

    it('el correo entra con mayúsculas o espacios alrededor', async () => {
      const { correo } = await crearCuenta();

      expect((await entrar(`  ${correo.toUpperCase()} `)).statusCode).toBe(201);
    });

    it('la contraseña se compara tal como se escribió', async () => {
      const { correo } = await crearCuenta();

      const estados: number[] = [];
      for (const contrasena of [CLAVE.normalize('NFD'), CLAVE.trim(), CLAVE.toUpperCase()])
        estados.push((await entrar(correo, { contrasena })).statusCode);

      expect(estados).toEqual([201, 401, 401]);
    });
  });

  describe('datos que no permiten entrar', () => {
    const CASOS: [string, () => Promise<{ correo: string; contrasena?: string }>][] = [
      ['un correo inexistente', () => Promise.resolve({ correo: nuevoCorreo() })],
      [
        'una contraseña errada',
        async () => ({ ...(await crearCuenta()), contrasena: 'Clave-errada-9' }),
      ],
      ['una cuenta sin contraseña', () => crearCuenta(['TUTOR'], { contrasenaHash: null })],
      ['una cuenta activa solo de estudiante', () => crearCuenta(['ESTUDIANTE'])],
      ['una cuenta activa sin roles', () => crearCuenta([])],
      [
        'una cuenta suprimida',
        async () => {
          const cuenta = await crearCuenta();
          await db.usuario.update({
            where: { id: cuenta.id },
            data: {
              nombreOSeudonimo: 'Cuenta suprimida',
              correo: null,
              contrasenaHash: null,
              estadoCuenta: 'ELIMINADA_O_ANONIMIZADA',
            },
          });
          return cuenta;
        },
      ],
    ];

    it.each(CASOS)('%s recibe el 401 general, con un solo cálculo', async (_caso, preparar) => {
      const { correo, contrasena } = await preparar();

      const r = await entrar(correo, contrasena ? { contrasena } : {});

      expect(r.statusCode).toBe(401);
      expect(r.json()).toEqual(INCORRECTAS);
      expect(r.headers).not.toHaveProperty('set-cookie');
      expect(r.headers).not.toHaveProperty('retry-after');
      expect(verify).toHaveBeenCalledTimes(1);
      expect(vi.mocked(verify).mock.calls[0]![0]).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
      expect(vi.mocked(verify).mock.calls[0]![2]).toBeUndefined();
    });

    it.each(CASOS)('%s tiene el mismo límite de intentos', async (_caso, preparar) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const { correo, contrasena } = await preparar();

      const respuestas: Respuesta[] = [];
      for (let i = 0; i < 6; i++)
        respuestas.push(await entrar(correo, contrasena ? { contrasena } : {}));

      expect(respuestas.map((r) => r.statusCode)).toEqual([401, 401, 401, 401, 401, 429]);
      expect(respuestas[5]!.headers['retry-after']).toBe('900');
      expect(respuestas[5]!.json()).toEqual({
        type: 'about:blank',
        title: 'Demasiadas solicitudes',
        status: 429,
        detail: 'Hubo demasiados intentos. Espere 15 minutos y vuelva a intentarlo.',
        instance: URL_ENTRADA,
      });
    });
  });

  describe('cuenta pendiente de aprobación', () => {
    const pendiente = () => crearCuenta([], { estadoCuenta: 'PENDIENTE_APROBACION' });

    it('con la contraseña correcta recibe su aviso, sin sesión', async () => {
      const { id, correo } = await pendiente();

      const r = await entrar(correo);

      expect(r.statusCode).toBe(403);
      expect(r.headers).not.toHaveProperty('set-cookie');
      expect(r.json()).toEqual({
        type: 'about:blank',
        title: 'Sin permiso',
        status: 403,
        detail: 'Su cuenta sigue pendiente de aprobación. Todavía no da acceso a estudiantes.',
        instance: URL_ENTRADA,
      });
      expect(await contarSesiones(id)).toBe(0);
      expect(verify).toHaveBeenCalledTimes(1);
    });

    it('con una errada recibe el 401 general', async () => {
      const { correo } = await pendiente();

      expect((await entrar(correo, { contrasena: 'Clave-errada-9' })).json()).toEqual(INCORRECTAS);
    });

    it('la contraseña correcta no cuenta como fallo ni borra los anteriores', async () => {
      const { correo } = await pendiente();
      const estados: number[] = [];
      for (const contrasena of ['a', 'b', 'c', 'd', ...Array<string>(6).fill(CLAVE), 'e', CLAVE])
        estados.push((await entrar(correo, { contrasena })).statusCode);

      expect(estados).toEqual([401, 401, 401, 401, 403, 403, 403, 403, 403, 403, 401, 429]);
    });
  });

  describe('límites', () => {
    it('una entrada correcta después de 4 fallos reinicia la cuenta', async () => {
      const { correo } = await crearCuenta();
      const estados: number[] = [];
      for (const contrasena of ['a', 'b', 'c', 'd', CLAVE, 'e', 'f', 'g', 'h', 'i', CLAVE])
        estados.push((await entrar(correo, { contrasena })).statusCode);

      expect(estados).toEqual([401, 401, 401, 401, 201, 401, 401, 401, 401, 401, 429]);
    });

    it('después de 5 fallos, la contraseña correcta recibe el mismo 429, sin comprobarla', async () => {
      const { id, correo } = await crearCuenta();
      for (const contrasena of ['a', 'b', 'c', 'd', 'e']) await entrar(correo, { contrasena });
      vi.mocked(verify).mockClear();

      const r = await entrar(correo);

      expect(r.statusCode).toBe(429);
      expect(Number(r.headers['retry-after'])).toBeGreaterThan(890);
      expect(verify).not.toHaveBeenCalled();
      expect(await contarSesiones(id)).toBe(0);
    });

    it('las operaciones con una sesión abierta no cuentan en el límite de 120', async () => {
      const token = await abrir((await crearCuenta()).correo);
      const estados = new Set<number>();
      for (let i = 0; i < 125; i++) estados.add((await consultar(token)).statusCode);

      expect([...estados]).toEqual([200]);
    });

    it('de 10 entradas erradas simultáneas, solo 5 se comprueban', async () => {
      const { correo } = await crearCuenta();
      const respuestas = await Promise.all(
        Array.from({ length: 10 }, () => entrar(correo, { contrasena: 'Clave-errada-9' })),
      );

      expect(respuestas.map((r) => r.statusCode).filter((e) => e === 401)).toHaveLength(5);
      expect(respuestas.map((r) => r.statusCode).filter((e) => e === 429)).toHaveLength(5);
      expect(verify).toHaveBeenCalledTimes(5);
    });
  });

  describe('sesión anterior', () => {
    it('al entrar se borra solo la de ese navegador y el token es nuevo', async () => {
      const { correo } = await crearCuenta();
      const [anterior, otroNavegador] = [await abrir(correo), await abrir(correo)];

      const nuevo = await abrir(correo, anterior);

      expect(nuevo).not.toBe(anterior);
      expect(await Promise.all([anterior, otroNavegador, nuevo].map(sirve))).toEqual([
        false,
        true,
        true,
      ]);
    });

    it('también se borra si era de otra persona', async () => {
      const [una, otra] = [await crearCuenta(), await crearCuenta()];
      const anterior = await abrir(una.correo);

      const nuevo = await abrir(otra.correo, anterior);

      expect(await sirve(anterior)).toBe(false);
      expect((await consultar(nuevo)).json().usuario.id).toBe(otra.id);
    });

    it('si la entrada falla, la sesión y la cookie anteriores siguen', async () => {
      const { correo } = await crearCuenta();
      const soloEstudiante = await crearCuenta(['ESTUDIANTE']);
      const pendiente = await crearCuenta([], { estadoCuenta: 'PENDIENTE_APROBACION' });
      const token = await abrir(correo);

      const fallidas = [
        await entrar(correo, { contrasena: 'Clave-errada-9', token }),
        await entrar(correo, { contrasena: '', token }),
        await entrar(soloEstudiante.correo, { token }),
        await entrar(pendiente.correo, { token }),
      ];

      expect(fallidas.map((r) => r.statusCode)).toEqual([401, 400, 401, 403]);
      for (const r of fallidas) expect(r.headers).not.toHaveProperty('set-cookie');
      expect(await sirve(token)).toBe(true);
    });

    it.each<[string, (correo: string) => void]>([
      [
        'de crear la sesión',
        (correo) => {
          const abrirDeVerdad = sesiones.abrir.bind(sesiones);
          vi.spyOn(sesiones, 'abrir').mockImplementationOnce(async (tx, ...datos) => {
            const nuevo = await abrirDeVerdad(tx, ...datos);
            await tx.$executeRaw`SELECT ${correo}::uuid`;
            return nuevo;
          });
        },
      ],
      [
        'de cerrar la anterior',
        (correo) => {
          const cerrarDeVerdad = sesiones.cerrar.bind(sesiones);
          vi.spyOn(sesiones, 'cerrar').mockImplementationOnce(async (...datos) => {
            await cerrarDeVerdad(...datos);
            throw new Error(`Falló ${correo}`);
          });
        },
      ],
    ])('si la base falla después %s, responde 500 y no cambia nada', async (_caso, preparar) => {
      const { id, correo } = await crearCuenta();
      const token = await abrir(correo);
      preparar(correo);

      const r = await entrar(correo, { token });

      expect(r.statusCode).toBe(500);
      expect(r.headers).not.toHaveProperty('set-cookie');
      expect(r.json()).toEqual({
        type: 'about:blank',
        title: 'Error interno',
        status: 500,
        instance: URL_ENTRADA,
      });
      expect(await contarSesiones(id)).toBe(1);
      expect(await sirve(token)).toBe(true);
    });
  });

  // La entrada completa, dentro de la transacción que controla `enCarrera`.
  describe('carreras', () => {
    const limites = new LimitesService();
    afterAll(() => limites.onModuleDestroy());

    const entrarEn = (tx: Tx, correo: string, tokenAnterior?: string) => {
      const base = new Proxy(tx, {
        get: (cliente, nombre) =>
          nombre === '$transaction'
            ? (trabajo: (tx: Tx) => Promise<unknown>) => trabajo(tx)
            : Reflect.get(cliente, nombre),
      }) as PrismaService;
      return new EntradaService(base, sesiones, limites).entrar(
        { correo, contrasena: CLAVE },
        ip,
        tokenAnterior,
      );
    };

    const bloquear = (tx: Tx, usuarioId: string) =>
      tx.$queryRaw`SELECT id FROM "Usuario" WHERE id = ${usuarioId}::uuid FOR UPDATE`;

    /** Pasos de la sección 7 del ADR-0021. Todavía no tienen endpoint. */
    async function cambiarContrasena(tx: Tx, usuarioId: string): Promise<number> {
      await bloquear(tx, usuarioId);
      await tx.usuario.update({ where: { id: usuarioId }, data: { contrasenaHash: otraHuella } });
      const { count } = await tx.sesionAcceso.deleteMany({
        where: { usuarioId, medio: 'CONTRASENA' },
      });
      return count;
    }

    it('si la contraseña cambia primero, la entrada con la anterior recibe 401', async () => {
      const { id, correo } = await crearCuenta();

      await expect(
        enCarrera(
          db,
          (tx) => cambiarContrasena(tx, id),
          (tx) => entrarEn(tx, correo),
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      expect(await contarSesiones(id)).toBe(0);
      expect((await entrar(correo, { contrasena: OTRA_CLAVE })).statusCode).toBe(201);
    });

    it('si la entrada queda primero, el cambio espera y borra su sesión', async () => {
      const { id, correo } = await crearCuenta();
      let token = '';

      const borradas = await enCarrera(
        db,
        async (tx) => void ({ token } = await entrarEn(tx, correo)),
        (tx) => cambiarContrasena(tx, id),
      );

      expect(token).toMatch(/^[\w-]{43}$/);
      secretos.add(token);
      expect(borradas).toBe(1);
      expect(await sirve(token)).toBe(false);
    });

    it.each<[string, (tx: Tx, id: string) => Promise<unknown>]>([
      [
        'deja de estar activa',
        (tx, id) =>
          tx.usuario.update({ where: { id }, data: { estadoCuenta: 'PENDIENTE_APROBACION' } }),
      ],
      ['pierde el rol', (tx, id) => tx.usuarioRol.deleteMany({ where: { usuarioId: id } })],
    ])('si la cuenta %s después de la comprobación, recibe 401', async (_caso, cambiar) => {
      const { id, correo } = await crearCuenta();
      const anterior = await abrir((await crearCuenta()).correo);

      await expect(
        enCarrera(
          db,
          async (tx) => {
            await bloquear(tx, id);
            await cambiar(tx, id);
          },
          (tx) => entrarEn(tx, correo, anterior),
        ),
      ).rejects.toThrow(INCORRECTAS.detail);

      expect(await contarSesiones(id)).toBe(0);
      expect(await sirve(anterior)).toBe(true);
    });
  });

  describe('limpieza', () => {
    /** Una sesión de otra cuenta que venció por inactividad hace 1 segundo. */
    async function vencida(): Promise<string> {
      const { id: usuarioId } = await crearCuenta();
      const actividad = new Date(Date.now() - 60 * MINUTO - 1_000);
      const { id } = await db.sesionAcceso.create({
        data: {
          tokenHash: randomUUID(),
          usuarioId,
          medio: 'CONTRASENA',
          creadaEn: actividad,
          ultimaActividadEn: actividad,
          venceEn: new Date(actividad.getTime() + 24 * 60 * MINUTO),
        },
      });
      return id;
    }
    const existe = async (id: string) => (await db.sesionAcceso.count({ where: { id } })) === 1;

    it('entrar borra las vencidas de todas las cuentas y deja las vigentes', async () => {
      const vigente = await abrir((await crearCuenta()).correo);
      const id = await vencida();

      expect((await entrar((await crearCuenta()).correo)).statusCode).toBe(201);

      expect(await existe(id)).toBe(false);
      expect(await sirve(vigente)).toBe(true);
    });

    it('una entrada fallida no limpia', async () => {
      const id = await vencida();

      expect((await entrar(nuevoCorreo())).statusCode).toBe(401);

      expect(await existe(id)).toBe(true);
    });

    it('si falla, la entrada sigue en 201 y la sesión sirve', async () => {
      const { correo } = await crearCuenta();
      vi.spyOn(sesiones, 'borrarVencidas').mockRejectedValueOnce(new Error(`Falló ${correo}`));

      const r = await entrar(correo);

      expect(r.statusCode).toBe(201);
      expect(await sirve(tokenDe(r))).toBe(true);
      expect(registro.join('\n')).toContain('No se pudieron borrar las sesiones vencidas');
    });

    it('omite, sin esperar, la sesión que se está renovando', async () => {
      const { correo } = await crearCuenta();
      const id = await vencida();
      const antesDeVencer = new Date(Date.now() - 5_000);

      // Si la limpieza esperara a esta transacción, las dos se cancelarían a los 5 segundos.
      const estado = await db.$transaction(async (tx) => {
        await sesiones.registrarActividad(id, antesDeVencer, tx);
        return (await entrar(correo)).statusCode;
      });

      expect(estado).toBe(201);
      expect((await db.sesionAcceso.findUnique({ where: { id } }))?.ultimaActividadEn).toEqual(
        antesDeVencer,
      );
    });

    it('una renovación tardía no revive la que borró la entrada', async () => {
      const { correo } = await crearCuenta();
      const id = await vencida();
      await entrar(correo);

      expect(await sesiones.registrarActividad(id, new Date(Date.now() - 5_000))).toBeUndefined();
      expect(await existe(id)).toBe(false);
    });
  });
});
