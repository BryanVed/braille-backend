import { createHash, randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { inject, vi } from 'vitest';
import { ROLES } from '../../src/carga-inicial/catalogo.js';
import type { NombreRol } from '../../src/comun/roles.js';
import type { Configuracion } from '../../src/config/configuracion.js';
import type { MedioAcceso, Prisma } from '../../src/generated/prisma/client.js';
import { AUTORIZACION_DATOS } from '../../src/identidad/autorizacion-datos.js';
import { CorreoService, type Correo } from '../../src/identidad/correo.service.js';
import { CuentasService, type DatosDeCuenta } from '../../src/identidad/cuentas.service.js';
import { EnlacesService } from '../../src/identidad/enlaces.service.js';
import { SesionesService } from '../../src/identidad/sesiones.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { crearApp } from '../soporte/crear-app.js';
import { baseEn, enCarrera } from './soporte/carrera.js';

// La creación completa sobre `braille_pruebas_api`, con Argon2id real. Guarda filas: cada prueba crea sus
// personas. Los datos inválidos y el 503 se prueban en `test/usuarios.e2e-spec.ts`.
type Tx = Prisma.TransactionClient;
type RolNuevo = DatosDeCuenta['rol'];

const USUARIOS = '/v1/usuarios';
const NOMBRE = 'Persona Ficticia';
const CLAVE = 'Clave-propia-1';
const DIA = 24 * 60 * 60_000;
const EN_USO = {
  type: 'about:blank',
  title: 'Conflicto',
  status: 409,
  detail: 'Ese correo ya es de otra cuenta. No se creó la cuenta.',
  instance: USUARIOS,
};
const ERROR_INTERNO = {
  type: 'about:blank',
  title: 'Error interno',
  status: 500,
  instance: USUARIOS,
};
const NUEVOS: [RolNuevo][] = [['TUTOR'], ['ADMINISTRADOR']];

describe('Creación de cuentas con PostgreSQL (RF-56, RN-11, RN-14)', () => {
  let app: NestFastifyApplication;
  let db: PrismaService;
  let correos: CorreoService;
  let enlaces: EnlacesService;
  const registro: string[] = [];
  const enviados: Correo[] = [];
  /** Datos que ninguna prueba puede dejar en el registro. */
  const secretos = new Set<string>();
  let administrador: string;
  let sesion: string;
  let correo: string;

  beforeAll(async () => {
    db = new PrismaService({ urlBaseDeDatos: inject('urlBaseDePruebasApi') } as Configuracion);
    vi.stubEnv('ORIGENES_WEB', 'https://sitio.ejemplo.test, https://otro.ejemplo.test');
    app = await crearApp({ base: db, registro });
    vi.unstubAllEnvs();
    correos = app.get(CorreoService, { strict: false });
    enlaces = app.get(EnlacesService, { strict: false });
  });
  afterAll(() => app?.close());
  beforeEach(async () => {
    registro.length = enviados.length = 0;
    secretos.clear();
    for (const dato of [NOMBRE, CLAVE, '@ejemplo.test']) secretos.add(dato);
    vi.spyOn(correos, 'enviar').mockImplementation((enviado) => {
      enviados.push(enviado);
      return Promise.resolve();
    });
    administrador = await guardarPersona(['ADMINISTRADOR']);
    sesion = await abrirSesion(administrador);
    correo = `${randomUUID()}@ejemplo.test`;
  });
  afterEach(async () => {
    await correos.terminarEnvios();
    vi.restoreAllMocks();
    // Caso 143.
    for (const dato of secretos) expect(registro.join('\n')).not.toContain(dato);
  });

  /** Una persona que ya tiene cuenta, sin pasar por la API. */
  async function guardarPersona(
    roles: NombreRol[],
    cambios: Partial<Prisma.UsuarioCreateInput> = {},
  ): Promise<string> {
    const ahora = new Date();
    const { id } = await db.usuario.create({
      data: {
        nombreOSeudonimo: 'Ana',
        esMenorEdad: false,
        estadoCuenta: 'ACTIVA',
        fechaRegistro: ahora,
        roles: { create: roles.map((rol) => ({ rolId: idDe(rol), fechaAsignacion: ahora })) },
        ...cambios,
      },
    });
    return id;
  }
  const idDe = (rol: NombreRol) => ROLES.find((r) => r.nombre === rol.toLowerCase())!.id;

  async function abrirSesion(usuarioId: string, medio: MedioAcceso = 'CONTRASENA') {
    const token = await app.get(SesionesService, { strict: false }).abrir(db, { usuarioId, medio });
    secretos.add(token!);
    return token!;
  }

  const datosDe = (cambios: Partial<DatosDeCuenta> = {}): DatosDeCuenta => ({
    nombre: NOMBRE,
    correo,
    rol: 'TUTOR',
    autorizacion: { confirmada: true, version: AUTORIZACION_DATOS.version },
    ...cambios,
  });
  const enviar = (url: string, payload: object, token?: string) =>
    app.inject({
      method: 'POST',
      url,
      payload,
      headers: token ? { cookie: `__Host-sesion_acceso=${token}` } : {},
    });
  const crear = (cambios?: Partial<DatosDeCuenta>, token = sesion) =>
    enviar(USUARIOS, datosDe(cambios), token);
  const entrar = (contrasena = CLAVE) => enviar('/v1/sesion-acceso', { correo, contrasena });

  /** El token viaja solo en el correo. */
  function tokenDelCorreo(): string {
    const token = /#([\w-]{43})$/m.exec(enviados.at(-1)?.texto ?? '')?.[1];
    if (!token) throw new Error('No llegó un enlace.');
    secretos.add(token);
    return token;
  }
  const cuentaNueva = () =>
    db.usuario.findUnique({
      where: { correo },
      include: {
        roles: { include: { rol: true } },
        autorizaciones: true,
        tokensRecuperacion: true,
        solicitudesRol: true,
        sesionesAcceso: true,
        preferencia: true,
      },
    });
  /** Todo lo que este administrador dejó en la base. */
  const huellasDeQuienCrea = async () => [
    await db.usuario.count({ where: { creadoPorId: administrador } }),
    await db.usuarioRol.count({ where: { asignadoPorId: administrador } }),
    await db.registroAutorizacion.count({ where: { registradoPorId: administrador } }),
  ];
  async function nadaCreado() {
    await correos.terminarEnvios();
    expect(await huellasDeQuienCrea()).toEqual([0, 0, 0]);
    expect(enviados).toEqual([]);
  }

  describe.each(NUEVOS)('casos 130 a 134 y 140: una cuenta de %s', (rol) => {
    it('caso 130: queda activa, sin contraseña, con su rol, su autorización y su enlace', async () => {
      const antes = Date.now();

      const r = await crear({ rol, nombre: ` ${NOMBRE} `, correo: ` ${correo.toUpperCase()} ` });

      expect(r.statusCode).toBe(201);
      const cuenta = await cuentaNueva();
      expect(cuenta).toMatchObject({
        nombreOSeudonimo: NOMBRE,
        correo,
        contrasenaHash: null,
        codigoAccesoHash: null,
        estadoCuenta: 'ACTIVA',
        esMenorEdad: false,
        esAutoregistro: false,
        esCuentaPrueba: false,
        roles: [{ rol: { nombre: rol.toLowerCase() } }],
        autorizaciones: [
          {
            tipo: 'TRATAMIENTO_DATOS',
            versionFormato: AUTORIZACION_DATOS.version,
            fechaRetiro: null,
          },
        ],
        tokensRecuperacion: [{ proposito: 'RECUPERAR_CONTRASENA', usadoEn: null }],
        solicitudesRol: [],
        sesionesAcceso: [],
        // Solo son de los estudiantes.
        edadDeclarada: null,
        preferencia: null,
      });
      const [enlace] = cuenta!.tokensRecuperacion;
      expect(enlace!.expiraEn.getTime() - enlace!.creadoEn.getTime()).toBe(DIA);
      for (const fecha of [
        enlace!.creadoEn,
        cuenta!.fechaRegistro,
        cuenta!.roles[0]!.fechaAsignacion,
        cuenta!.autorizaciones[0]!.fechaOtorgamiento,
      ]) {
        expect(fecha.getTime()).toBeGreaterThanOrEqual(antes);
        expect(fecha.getTime()).toBeLessThanOrEqual(Date.now());
      }
    });

    it('caso 131: queda quién la creó, asignó el rol y registró la autorización', async () => {
      await crear({ rol });

      expect(await cuentaNueva()).toMatchObject({
        creadoPorId: administrador,
        roles: [{ asignadoPorId: administrador }],
        autorizaciones: [{ registradoPorId: administrador, otorgadoPor: 'TITULAR' }],
      });
    });

    it('caso 132: la respuesta trae la cuenta y no el enlace', async () => {
      const r = await crear({ rol });
      await correos.terminarEnvios();

      const token = tokenDelCorreo();
      const { id, tokensRecuperacion } = (await cuentaNueva())!;
      expect(r.json()).toEqual({ id, nombre: NOMBRE, correo, rol });
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.headers).not.toHaveProperty('set-cookie');
      const respuesta = `${r.body} ${JSON.stringify(r.headers)}`;
      for (const dato of [token, tokensRecuperacion[0]!.tokenHash, 'crear-contrasena'])
        expect(respuesta).not.toContain(dato);
    });

    it('envía un solo correo, con el enlace solo en su línea y sin punto', async () => {
      await crear({ rol });
      await correos.terminarEnvios();

      const token = tokenDelCorreo();
      expect(enviados).toEqual([
        {
          para: correo,
          asunto: 'Cree su contraseña',
          texto:
            'Un administrador creó una cuenta para usted. Abra este enlace para crear su contraseña:\n' +
            `https://sitio.ejemplo.test/crear-contrasena#${token}\n` +
            'Sirve una sola vez, durante 24 horas. Si se vence, use la opción de recuperar la ' +
            'contraseña con este mismo correo.',
        },
      ]);
      expect((await cuentaNueva())!.tokensRecuperacion[0]!.tokenHash).toBe(
        createHash('sha256').update(token).digest('hex'),
      );
    });

    it('casos 133 y 134: solo entra después de crear su contraseña, con su rol y nada más', async () => {
      await crear({ rol });
      await correos.terminarEnvios();

      const antes = await entrar();
      expect(antes.statusCode).toBe(401);
      expect(antes.json().detail).toBe(
        'El correo o la contraseña no son correctos. Revise los datos y vuelva a intentarlo.',
      );

      const cambio = { token: tokenDelCorreo(), contrasena: CLAVE };
      expect((await enviar('/v1/recuperacion-contrasena/cambio', cambio)).statusCode).toBe(204);
      const entrada = await entrar();
      expect(entrada.statusCode).toBe(201);
      expect(entrada.json()).toMatchObject({ usuario: { nombre: NOMBRE }, roles: [rol] });

      const suSesion = /__Host-sesion_acceso=([^;]+)/.exec(String(entrada.headers['set-cookie']));
      secretos.add(suSesion![1]!);
      const otra = await crear({ correo: `otra-${correo}` }, suSesion![1]);
      expect(otra.statusCode).toBe(rol === 'ADMINISTRADOR' ? 201 : 403);
    });

    it('caso 135: sin la autorización vigente no crea nada', async () => {
      const { version } = AUTORIZACION_DATOS;
      for (const autorizacion of [
        { confirmada: false, version },
        { confirmada: true, version: 'anterior' },
      ]) {
        const datos = { ...datosDe({ rol }), autorizacion };
        expect((await enviar(USUARIOS, datos, sesion)).statusCode).toBe(400);
      }

      await nadaCreado();
    });
  });

  describe('correo repetido', () => {
    it.each<[string, NombreRol[], Partial<Prisma.UsuarioCreateInput>]>([
      ['un tutor', ['TUTOR'], {}],
      ['un estudiante', ['ESTUDIANTE'], {}],
      ['una cuenta pendiente', ['TUTOR'], { estadoCuenta: 'PENDIENTE_APROBACION' }],
    ])('caso 136: si es de %s, responde 409 y no cambia nada', async (_caso, roles, cambios) => {
      await guardarPersona(roles, { correo, ...cambios });
      const antes = await cuentaNueva();

      for (const forma of [correo, ` ${correo.toUpperCase()} `]) {
        const r = await crear({ correo: forma });
        expect(r.statusCode).toBe(409);
        expect(r.json()).toEqual(EN_USO);
      }

      expect(await cuentaNueva()).toEqual(antes);
      await nadaCreado();
    });

    it('caso 137: si dos creaciones coinciden, la segunda espera y recibe el 409', async () => {
      const crearEn = (tx: Tx, nombre: string) =>
        new CuentasService(baseEn(tx), enlaces, correos, {
          entorno: 'test',
        } as Configuracion).crear(datosDe({ nombre }), administrador);

      const segunda = enCarrera(
        db,
        (tx) => crearEn(tx, NOMBRE),
        (tx) => crearEn(tx, 'Otra persona'),
      );

      const error = await segunda.then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as Error).message).toBe(EN_USO.detail);
      expect((await cuentaNueva())!.nombreOSeudonimo).toBe(NOMBRE);
      expect(await huellasDeQuienCrea()).toEqual([1, 1, 1]);
      await correos.terminarEnvios();
      expect(enviados).toHaveLength(1);
    });

    it('caso 137: por la API, solo una de cinco creaciones recibe 201', async () => {
      const respuestas = await Promise.all(Array.from({ length: 5 }, () => crear()));

      expect(respuestas.map((r) => r.statusCode).sort()).toEqual([201, 409, 409, 409, 409]);
      expect(await huellasDeQuienCrea()).toEqual([1, 1, 1]);
      await correos.terminarEnvios();
      expect(enviados).toHaveLength(1);
    });
  });

  it.each<[string, number, () => Promise<string | undefined>]>([
    ['sin sesión', 401, () => Promise.resolve(undefined)],
    ['con sesión de tutor', 403, async () => abrirSesion(await guardarPersona(['TUTOR']))],
    [
      'con sesión de estudiante',
      403,
      async () => abrirSesion(await guardarPersona(['ESTUDIANTE']), 'CODIGO'),
    ],
    [
      'un administrador que entró con su código de estudiante',
      403,
      async () => abrirSesion(await guardarPersona(['ESTUDIANTE', 'ADMINISTRADOR']), 'CODIGO'),
    ],
  ])('caso 139: %s recibe %i y no crea nada', async (_caso, estado, preparar) => {
    const token = await preparar();

    const r = await enviar(USUARIOS, datosDe(), token);

    expect(r.statusCode).toBe(estado);
    expect(await cuentaNueva()).toBeNull();
    // También con datos inválidos: el acceso va antes que la validación.
    expect((await enviar(USUARIOS, {}, token)).statusCode).toBe(estado);
  });

  describe('fallas', () => {
    it.each<[string, () => void]>([
      [
        'después del último paso',
        () => {
          const emitirDeVerdad = enlaces.emitir.bind(enlaces);
          vi.spyOn(enlaces, 'emitir').mockImplementationOnce(async (...datos) => {
            await emitirDeVerdad(...datos);
            throw new Error(`Falló ${correo}`);
          });
        },
      ],
      [
        'con otro dato repetido, que no es el correo',
        () =>
          void vi.spyOn(enlaces, 'emitir').mockImplementationOnce(async (tx, { usuarioId }) => {
            const ahora = new Date();
            const fila = {
              usuarioId,
              proposito: 'RECUPERAR_CONTRASENA' as const,
              tokenHash: randomUUID(),
              creadoEn: ahora,
              expiraEn: new Date(ahora.getTime() + DIA),
            };
            await tx.tokenRecuperacion.createMany({ data: [fila, fila] });
            return '';
          }),
      ],
    ])('caso 142: si falla %s, responde 500 sin nada a medias', async (_caso, preparar) => {
      preparar();

      const r = await crear();

      expect(r.statusCode).toBe(500);
      expect(r.json()).toEqual(ERROR_INTERNO);
      expect(enlaces.emitir).toHaveBeenCalledTimes(1);
      expect(registro.join('\n')).toContain('POST /v1/usuarios');
      expect(await cuentaNueva()).toBeNull();
      await nadaCreado();
      expect((await crear()).statusCode).toBe(201);
    });

    it('si falla el envío, la cuenta queda creada y se puede pedir otro enlace', async () => {
      vi.mocked(correos.enviar).mockImplementationOnce((enviado) => {
        enviados.push(enviado);
        return Promise.reject(new Error(`Falló ${enviado.para}: ${enviado.texto}`));
      });

      const r = await crear();
      await correos.terminarEnvios();

      const perdido = tokenDelCorreo();
      expect(r.statusCode).toBe(201);
      expect(registro.join('\n')).toContain('No se pudo enviar el enlace de una cuenta nueva');
      expect((await cuentaNueva())!.tokensRecuperacion).toHaveLength(1);

      expect((await enviar('/v1/recuperacion-contrasena', { correo })).statusCode).toBe(202);
      await correos.terminarEnvios();
      const token = tokenDelCorreo();
      expect(token).not.toBe(perdido);
      const cambio = { token, contrasena: CLAVE };
      expect((await enviar('/v1/recuperacion-contrasena/cambio', cambio)).statusCode).toBe(204);
      expect((await entrar()).statusCode).toBe(201);
    });

    it('el correo sale después de confirmar la cuenta', async () => {
      let vista: unknown;
      vi.mocked(correos.enviar).mockImplementationOnce(async () => {
        // Otra conexión solo ve lo confirmado.
        vista = await cuentaNueva();
      });

      await crear();
      await correos.terminarEnvios();

      expect(vista).toMatchObject({ correo });
    });
  });
});
