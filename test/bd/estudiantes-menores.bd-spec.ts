import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { inject, vi } from 'vitest';
import { ROLES } from '../../src/carga-inicial/catalogo.js';
import type { SesionVigente } from '../../src/comun/acceso.js';
import { diaEnBogota, hoyEnBogota, inicioDelDiaEnBogota } from '../../src/comun/fecha.js';
import type { NombreRol } from '../../src/comun/roles.js';
import type { Configuracion } from '../../src/config/configuracion.js';
import type { Prisma } from '../../src/generated/prisma/client.js';
import { GruposService } from '../../src/grupos/grupos.service.js';
import { AUTORIZACION_ACUDIENTE } from '../../src/identidad/autorizacion-datos.js';
import { CodigosService } from '../../src/identidad/codigos.service.js';
import { IdentidadService } from '../../src/identidad/identidad.service.js';
import { BLOQUEO_DE_SEUDONIMOS, generarSeudonimo } from '../../src/identidad/seudonimo.js';
import { SesionesService } from '../../src/identidad/sesiones.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { crearApp } from '../soporte/crear-app.js';
import { baseEn, enCarrera } from './soporte/carrera.js';

vi.mock(import('../../src/identidad/seudonimo.js'), async (original) => {
  const real = await original();
  return { ...real, generarSeudonimo: vi.fn(real.generarSeudonimo) };
});

// El registro previo, la autorización del acudiente y la activación sobre `braille_pruebas_api`. Guarda
// filas: cada prueba crea sus personas. Los datos inválidos se prueban en
// `test/estudiantes-menores.e2e-spec.ts`.
type Tx = Prisma.TransactionClient;

const ESTUDIANTES = '/v1/estudiantes';
const PREVIOS = `${ESTUDIANTES}/registros-previos`;
const NOMBRE = 'Persona Ficticia';
const EDAD = 13;
const SIN_CAMBIOS = 'Esa cuenta no es un registro previo. No se cambió nada.';
const YA_REGISTRADA = 'La autorización del acudiente ya está registrada.';
const SIN_AUTORIZACION =
  'Falta la autorización del acudiente. Pida a un administrador que la registre. No se guardó ningún dato.';
const DIA = 24 * 60 * 60_000;

describe('Estudiantes menores de edad con PostgreSQL (RF-27, RF-51, RN-05, RN-14)', () => {
  let app: NestFastifyApplication;
  let db: PrismaService;
  let codigos: CodigosService;
  let identidad: IdentidadService;
  const registro: string[] = [];
  /** Datos que ninguna prueba puede dejar en el registro. */
  const secretos = new Set<string>();
  let administrador: string;
  let tutor: string;
  let deAdministrador: string;
  let deTutor: string;

  beforeAll(async () => {
    db = new PrismaService({ urlBaseDeDatos: inject('urlBaseDePruebasApi') } as Configuracion);
    app = await crearApp({ base: db, registro });
    codigos = app.get(CodigosService, { strict: false });
    identidad = app.get(IdentidadService, { strict: false });
  });
  afterAll(() => app?.close());
  beforeEach(async () => {
    registro.length = 0;
    secretos.clear();
    secretos.add(NOMBRE);
    vi.mocked(generarSeudonimo).mockClear();
    vi.spyOn(codigos, 'generar');
    administrador = await guardarPersona(['ADMINISTRADOR']);
    tutor = await guardarPersona(['TUTOR']);
    deAdministrador = await abrirSesion(administrador);
    deTutor = await abrirSesion(tutor);
  });
  afterEach(() => {
    for (const { value } of vi.mocked(codigos.generar).mock.results) secretos.add(String(value));
    for (const { value } of vi.mocked(generarSeudonimo).mock.results) secretos.add(String(value));
    vi.restoreAllMocks();
    for (const dato of secretos) expect(registro.join('\n')).not.toContain(dato);
    expect(registro.join('\n')).not.toMatch(new RegExp(`edad\\w*\\W+${EDAD}`, 'i'));
  });

  /** Una persona que ya tiene cuenta, sin pasar por la API. */
  async function guardarPersona(
    roles: NombreRol[],
    cambios: Partial<Prisma.UsuarioCreateInput> = {},
  ): Promise<string> {
    const ahora = new Date();
    const { id } = await db.usuario.create({
      data: {
        nombreOSeudonimo:
          cambios.estadoCuenta === 'ELIMINADA_O_ANONIMIZADA' ? 'Cuenta suprimida' : 'Ana',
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

  async function abrirSesion(usuarioId: string) {
    const token = await app
      .get(SesionesService, { strict: false })
      .abrir(db, { usuarioId, medio: 'CONTRASENA' });
    secretos.add(token!);
    return token!;
  }
  /** Lo que recibe un servicio de quien hace la petición. */
  const sesionDe = (id: string, ...roles: NombreRol[]) =>
    ({ usuario: { id, nombre: 'Ana' }, roles }) as SesionVigente;

  const pedir = (url: string, token: string, payload?: object, en = app) =>
    en.inject({
      method: 'POST',
      url,
      payload,
      headers: { cookie: `__Host-sesion_acceso=${token}` },
    });
  const registrar = (token = deTutor, datos?: object) => pedir(PREVIOS, token, datos);
  const firma = (fechaFirma = diaEnBogota()) => ({
    confirmada: true as const,
    version: AUTORIZACION_ACUDIENTE.version,
    fechaFirma,
  });
  const autorizar = (id: string, token = deAdministrador, datos: object = firma()) =>
    pedir(`${ESTUDIANTES}/${id}/autorizacion-acudiente`, token, datos);
  const activar = (id: string, token = deTutor, datos: object = {}) =>
    pedir(`${ESTUDIANTES}/${id}/activacion`, token, {
      nombre: ` ${NOMBRE} `,
      edad: EDAD,
      ...datos,
    });
  const lista = async (token = deTutor): Promise<{ id: string; [dato: string]: unknown }[]> =>
    (
      await app.inject({
        method: 'GET',
        url: ESTUDIANTES,
        headers: { cookie: `__Host-sesion_acceso=${token}` },
      })
    ).json();

  /** La misma base con la API en producción y el texto del acudiente todavía ficticio. */
  async function enProduccion(trabajo: (produccion: NestFastifyApplication) => Promise<void>) {
    vi.stubEnv('NODE_ENV', 'production');
    const base = new PrismaService({
      urlBaseDeDatos: inject('urlBaseDePruebasApi'),
    } as Configuracion);
    const produccion = await crearApp({ base, registro });
    vi.unstubAllEnvs();
    try {
      expect(AUTORIZACION_ACUDIENTE.esFicticia).toBe(true);
      await trabajo(produccion);
    } finally {
      await produccion.close();
    }
  }

  /** La fila completa, con todo lo que cuelga de ella. */
  const cuentaDe = (id: string) =>
    db.usuario.findUniqueOrThrow({
      where: { id },
      include: {
        roles: { include: { rol: true } },
        autorizaciones: { orderBy: { fechaOtorgamiento: 'asc' } },
        preferencia: true,
        vinculosComoEstudiante: true,
        sesionesAcceso: true,
        tokensRecuperacion: true,
      },
    });
  /** Un registro previo del tutor, hecho con la API. */
  const previo = async (): Promise<string> => (await registrar()).json().id;
  const autorizado = async (): Promise<string> => {
    const id = await previo();
    expect((await autorizar(id)).statusCode).toBe(204);
    return id;
  };

  describe('el registro previo', () => {
    it.each(['sin cuerpo', 'con el cuerpo vacío'])(
      'caso 181: lo hace un tutor, %s, y solo queda lo mínimo',
      async (caso) => {
        const antes = Date.now();

        const r = await registrar(deTutor, caso === 'sin cuerpo' ? undefined : {});

        expect(r.statusCode).toBe(201);
        const { id, seudonimo } = r.json();
        expect(r.json()).toEqual({ id: expect.any(String), seudonimo: expect.any(String) });
        expect(seudonimo).toMatch(/^\p{Lu}\p{Ll}+ [0-9]{4}$/u);
        const cuenta = await cuentaDe(id);
        expect(cuenta).toEqual({
          id,
          nombreOSeudonimo: seudonimo,
          seudonimoInvestigacion: null,
          correo: null,
          contrasenaHash: null,
          codigoAccesoHash: null,
          intentosFallidosCodigo: 0,
          bloqueadoHasta: null,
          esMenorEdad: true,
          edadDeclarada: null,
          esAutoregistro: false,
          esCuentaPrueba: false,
          estadoCuenta: 'PREREGISTRO_MENOR',
          creadoPorId: tutor,
          fechaRegistro: expect.any(Date),
          roles: [
            {
              usuarioId: id,
              rolId: idDe('ESTUDIANTE'),
              rol: expect.objectContaining({ nombre: 'estudiante' }),
              fechaAsignacion: cuenta.fechaRegistro,
              asignadoPorId: tutor,
            },
          ],
          autorizaciones: [],
          preferencia: null,
          vinculosComoEstudiante: [
            {
              tutorId: tutor,
              estudianteId: id,
              activo: true,
              fechaAsignacion: cuenta.fechaRegistro,
            },
          ],
          sesionesAcceso: [],
          tokensRecuperacion: [],
        });
        expect(cuenta.fechaRegistro.getTime()).toBeGreaterThanOrEqual(antes);
        expect(cuenta.fechaRegistro.getTime()).toBeLessThanOrEqual(Date.now());
        expect(await lista()).toEqual([
          {
            id,
            nombre: seudonimo,
            estado: 'REGISTRO_PREVIO',
            esMenorDeEdad: true,
            tieneAutorizacion: false,
            tieneVinculo: true,
            grupos: [],
          },
        ]);
      },
    );

    it('caso 182: lo hace un administrador, con el tutor que elija o sin ninguno', async () => {
      const conDosRoles = await abrirSesion(await guardarPersona(['TUTOR', 'ADMINISTRADOR']));

      const conTutor = await registrar(deAdministrador, { tutorId: tutor });
      const sinTutor = [await registrar(deAdministrador), await registrar(conDosRoles)];

      expect([conTutor, ...sinTutor].map((r) => r.statusCode)).toEqual([201, 201, 201]);
      expect((await cuentaDe(conTutor.json().id)).vinculosComoEstudiante).toMatchObject([
        { tutorId: tutor, activo: true },
      ]);
      for (const r of sinTutor) {
        expect(await cuentaDe(r.json().id)).toMatchObject({
          estadoCuenta: 'PREREGISTRO_MENOR',
          vinculosComoEstudiante: [],
        });
      }
      expect((await lista()).map(({ id }) => id)).toEqual([conTutor.json().id]);
    });

    it('caso 182: si la persona elegida no puede ser tutora, no crea nada', async () => {
      const r = await registrar(deAdministrador, { tutorId: administrador });

      expect(r.statusCode).toBe(409);
      expect(r.json().detail).toBe(
        'Esa persona no puede ser tutora de este estudiante. Elija a otra de la lista.',
      );
      expect(await db.usuario.count({ where: { creadoPorId: administrador } })).toBe(0);
    });

    it('si falla el vínculo, no queda la cuenta', async () => {
      const registrarDeVerdad = identidad.registrarMenor.bind(identidad);
      vi.spyOn(identidad, 'registrarMenor').mockImplementation(async (tx, ...datos) => {
        const creada = await registrarDeVerdad(tx, ...datos);
        const vinculo = { tutorId: tutor, estudianteId: creada.id, fechaAsignacion: new Date() };
        await tx.vinculoTutorEstudiante.create({ data: vinculo });
        return creada;
      });

      expect((await registrar()).statusCode).toBe(500);
      expect(await db.usuario.count({ where: { creadoPorId: tutor } })).toBe(0);
    });

    it('caso 184: si el seudónimo ya es de otra cuenta, genera otro', async () => {
      const { seudonimo: ocupado } = (await registrar()).json();
      vi.mocked(generarSeudonimo).mockReturnValueOnce(ocupado).mockReturnValueOnce(ocupado);

      const r = await registrar();

      expect(r.statusCode).toBe(201);
      expect(r.json().seudonimo).not.toBe(ocupado);
      expect(generarSeudonimo).toHaveBeenCalledTimes(4);
    });

    it('caso 184: después de cinco seudónimos ocupados, falla y no guarda nada', async () => {
      const { seudonimo: ocupado } = (await registrar()).json();
      vi.mocked(generarSeudonimo).mockClear();
      for (let i = 0; i < 5; i++) vi.mocked(generarSeudonimo).mockReturnValueOnce(ocupado);

      expect((await registrar()).statusCode).toBe(500);
      expect(generarSeudonimo).toHaveBeenCalledTimes(5);
      expect(await db.usuario.count({ where: { creadoPorId: tutor } })).toBe(1);
      expect((await registrar()).statusCode).toBe(201);
    });

    it('en producción, con el texto ficticio, se permite', async () => {
      await enProduccion(async (produccion) => {
        const r = await pedir(PREVIOS, deTutor, undefined, produccion);
        const firmada = await pedir(
          `${ESTUDIANTES}/${r.json().id}/autorizacion-acudiente`,
          deAdministrador,
          firma(),
          produccion,
        );

        expect([r.statusCode, firmada.statusCode]).toEqual([201, 503]);
        expect((await cuentaDe(r.json().id)).autorizaciones).toEqual([]);
      });
    });

    it('al activar la cuenta, el seudónimo queda libre', async () => {
      const id = await autorizado();
      const { nombreOSeudonimo: seudonimo } = await cuentaDe(id);
      await activar(id);
      vi.mocked(generarSeudonimo).mockReturnValueOnce(seudonimo);

      expect((await registrar()).json().seudonimo).toBe(seudonimo);
    });
  });

  describe('la autorización del acudiente', () => {
    it('casos 185 y 186: guarda la versión, la fecha y quién la registró, y nada más', async () => {
      const id = await previo();
      const antes = await cuentaDe(id);
      const ayer = diaEnBogota(new Date(Date.now() - DIA));

      const r = await autorizar(id, deAdministrador, firma(ayer));

      expect(r.statusCode).toBe(204);
      expect(r.body).toBe('');
      expect(await cuentaDe(id)).toEqual({
        ...antes,
        autorizaciones: [
          {
            id: expect.any(String),
            usuarioId: id,
            tipo: 'TRATAMIENTO_DATOS',
            otorgadoPor: 'ACUDIENTE',
            versionFormato: AUTORIZACION_ACUDIENTE.version,
            fechaOtorgamiento: inicioDelDiaEnBogota(ayer),
            vigenteHasta: null,
            fechaRetiro: null,
            motivoCierre: null,
            registradoPorId: administrador,
            observaciones: null,
          },
        ],
      });
      expect(await lista()).toMatchObject([
        { id, estado: 'REGISTRO_PREVIO', tieneAutorizacion: true },
      ]);
    });

    it('caso 185: también si el registro previo no tiene tutor', async () => {
      const { id } = (await registrar(deAdministrador)).json();

      expect((await autorizar(id)).statusCode).toBe(204);
      expect((await activar(id, deAdministrador)).statusCode).toBe(200);
      expect((await cuentaDe(id)).vinculosComoEstudiante).toEqual([]);
    });

    it('caso 187: un tutor no la registra, exista o no el estudiante', async () => {
      const id = await previo();

      const respuestas = [await autorizar(id, deTutor), await autorizar(randomUUID(), deTutor)];

      expect(respuestas.map((r) => r.statusCode)).toEqual([403, 403]);
      expect(respuestas[0]!.json().detail).toBe(respuestas[1]!.json().detail);
      expect((await cuentaDe(id)).autorizaciones).toEqual([]);
    });

    it('caso 188: la segunda recibe 409 y vale la primera', async () => {
      const id = await autorizado();
      const antes = await cuentaDe(id);

      const r = await autorizar(id);

      expect(r.statusCode).toBe(409);
      expect(r.json().detail).toBe(YA_REGISTRADA);
      expect(await cuentaDe(id)).toEqual(antes);
    });

    it('caso 188: dos a la vez dejan una sola', async () => {
      const id = await previo();
      const [ayer, hoy] = [diaEnBogota(new Date(Date.now() - DIA)), diaEnBogota()];
      const registrarEn = (fechaFirma: string) => (tx: Tx) =>
        new GruposService(baseEn(tx), identidad).registrarAutorizacion(
          id,
          firma(fechaFirma),
          sesionDe(administrador, 'ADMINISTRADOR'),
        );

      const segunda = enCarrera(db, registrarEn(ayer), registrarEn(hoy));

      await expect(segunda).rejects.toMatchObject({ status: 409, message: YA_REGISTRADA });
      expect((await cuentaDe(id)).autorizaciones).toMatchObject([
        { fechaOtorgamiento: inicioDelDiaEnBogota(ayer) },
      ]);
    });

    it('después de un retiro se puede registrar otra, y la retirada queda', async () => {
      const id = await autorizado();
      const fechaRetiro = new Date();
      await db.registroAutorizacion.updateMany({
        where: { usuarioId: id },
        data: { fechaRetiro, motivoCierre: 'RETIRO' },
      });

      expect((await autorizar(id)).statusCode).toBe(204);

      const { autorizaciones } = await cuentaDe(id);
      expect(autorizaciones.map((a) => a.fechaRetiro?.getTime() ?? 0).sort()).toEqual([
        0,
        fechaRetiro.getTime(),
      ]);
    });

    it('una vencida sin retirar sigue ocupando el lugar', async () => {
      const id = await autorizado();
      await vencer(id);

      const r = await autorizar(id);

      expect(r.statusCode).toBe(409);
      expect(r.json().detail).toBe(YA_REGISTRADA);
    });

    it('caso 188: sobre una cuenta que no es un registro previo, 409 sin cambios', async () => {
      const activado = await autorizado();
      await activar(activado);
      for (const id of [
        activado,
        await guardarPersona(['ESTUDIANTE']),
        await guardarPersona(['ESTUDIANTE'], { esCuentaPrueba: true }),
      ]) {
        const antes = await cuentaDe(id);

        const r = await autorizar(id);

        expect(r.statusCode).toBe(409);
        expect(r.json().detail).toBe(SIN_CAMBIOS);
        expect(await cuentaDe(id)).toEqual(antes);
      }
    });
  });

  const vencer = (usuarioId: string, dias = 1) =>
    db.registroAutorizacion.updateMany({
      where: { usuarioId },
      data: { vigenteHasta: new Date(hoyEnBogota().getTime() - dias * DIA) },
    });

  describe('la activación', () => {
    it.each(['su tutor', 'un administrador'])(
      'caso 189: la hace %s y quedan los datos, el código y las preferencias',
      async (quien) => {
        const id = await autorizado();
        const previa = await cuentaDe(id);
        const antes = Date.now();

        const r = await activar(id, quien === 'su tutor' ? deTutor : deAdministrador);

        expect(r.statusCode).toBe(200);
        expect(r.json()).toEqual({
          id,
          nombre: NOMBRE,
          codigo: expect.stringMatching(/^[0-9]{6}$/),
        });
        expect(r.headers['cache-control']).toBe('no-store');
        const cuenta = await cuentaDe(id);
        expect(cuenta).toEqual({
          ...previa,
          nombreOSeudonimo: NOMBRE,
          edadDeclarada: EDAD,
          estadoCuenta: 'ACTIVA',
          codigoAccesoHash: codigos.huella(r.json().codigo),
          preferencia: {
            usuarioId: id,
            modoNarracion: null,
            modoEscritura: 'FORMACION',
            orientacionBotones: 'PIZARRA',
            tiempoCierreS: 3,
            anunciarPunto: true,
            altoContraste: false,
            escalaTexto: 100,
            celdaAmpliable: false,
            mostrarLetraTinta: false,
            grupoPrincipalId: null,
            actualizadoEn: expect.any(Date),
          },
        });
        expect(cuenta.preferencia!.actualizadoEn.getTime()).toBeGreaterThanOrEqual(antes);
        expect(await lista()).toEqual([
          {
            id,
            nombre: NOMBRE,
            estado: 'ACTIVA',
            esMenorDeEdad: true,
            tieneVinculo: true,
            grupos: [],
          },
        ]);
      },
    );

    it.each([1, 17])('caso 189: admite %i años', async (edad) => {
      const id = await autorizado();

      expect((await activar(id, deTutor, { edad })).statusCode).toBe(200);
      expect(await cuentaDe(id)).toMatchObject({ edadDeclarada: edad, esMenorEdad: true });
    });

    const cerrar = (
      usuarioId: string,
      cambios: Prisma.RegistroAutorizacionUpdateManyMutationInput,
    ) => db.registroAutorizacion.updateMany({ where: { usuarioId }, data: cambios });
    it.each<[string, (id: string) => Promise<unknown>]>([
      ['no existe', (id) => db.registroAutorizacion.deleteMany({ where: { usuarioId: id } })],
      ['está retirada', (id) => cerrar(id, { fechaRetiro: new Date(), motivoCierre: 'RETIRO' })],
      ['está vencida', vencer],
      ['es del titular', (id) => cerrar(id, { otorgadoPor: 'TITULAR' })],
      ['es de otro tipo', (id) => cerrar(id, { tipo: 'DATOS_SENSIBLES' })],
    ])('caso 190: si la autorización %s, 409 y no se guarda nada', async (_caso, preparar) => {
      const id = await autorizado();
      await preparar(id);
      const antes = await cuentaDe(id);

      const respuestas = [await activar(id), await activar(id, deAdministrador)];

      for (const r of respuestas) {
        expect(r.statusCode).toBe(409);
        expect(r.json().detail).toBe(SIN_AUTORIZACION);
        expect(r.body).not.toContain(NOMBRE);
      }
      expect(await cuentaDe(id)).toEqual(antes);
    });

    it('caso 190: la autorización vale todavía el día en que vence', async () => {
      const id = await autorizado();
      await vencer(id, 0);

      expect((await activar(id)).statusCode).toBe(200);
    });

    it('caso 190: en producción no sirve una autorización con el texto ficticio', async () => {
      const id = await autorizado();
      const antes = await cuentaDe(id);

      await enProduccion(async (produccion) => {
        const enviar = () =>
          pedir(
            `${ESTUDIANTES}/${id}/activacion`,
            deTutor,
            { nombre: NOMBRE, edad: 13 },
            produccion,
          );
        const conElFicticio = await enviar();
        AUTORIZACION_ACUDIENTE.esFicticia = false;
        const conElDefinitivo = await enviar().finally(
          () => (AUTORIZACION_ACUDIENTE.esFicticia = true),
        );

        for (const r of [conElFicticio, conElDefinitivo]) {
          expect(r.statusCode).toBe(409);
          expect(r.json().detail).toBe(SIN_AUTORIZACION);
        }
      });
      expect(await cuentaDe(id)).toEqual(antes);
    });

    it('caso 190: con 18 años, 400 y sigue en registro previo', async () => {
      const id = await autorizado();
      const antes = await cuentaDe(id);

      expect((await activar(id, deTutor, { edad: 18 })).statusCode).toBe(400);
      expect(await cuentaDe(id)).toEqual(antes);
    });

    it('caso 191: la segunda recibe 409 y el primer código sigue', async () => {
      const id = await autorizado();
      await activar(id);
      const antes = await cuentaDe(id);

      const r = await activar(id, deTutor, { nombre: 'Otra Persona' });

      expect(r.statusCode).toBe(409);
      expect(r.json().detail).toBe(SIN_CAMBIOS);
      expect(await cuentaDe(id)).toEqual(antes);
    });

    it('caso 191: una cuenta que nunca fue un registro previo no se activa', async () => {
      for (const id of [
        await guardarPersona(['ESTUDIANTE']),
        await guardarPersona(['ESTUDIANTE'], { esCuentaPrueba: true }),
      ]) {
        const antes = await cuentaDe(id);

        const r = await activar(id, deAdministrador);

        expect(r.statusCode).toBe(409);
        expect(r.json().detail).toBe(SIN_CAMBIOS);
        expect(await cuentaDe(id)).toEqual(antes);
      }
    });

    it('caso 191: si falla el último paso, 500 y el registro previo queda igual', async () => {
      const id = await autorizado();
      const antes = await cuentaDe(id);
      const activarDeVerdad = identidad.activarMenor.bind(identidad);
      vi.spyOn(identidad, 'activarMenor').mockImplementation(async (...datos) => {
        await activarDeVerdad(...datos);
        throw new Error('caída');
      });

      expect((await activar(id)).statusCode).toBe(500);
      expect(await cuentaDe(id)).toEqual(antes);

      vi.mocked(identidad.activarMenor).mockRestore();
      expect((await activar(id)).statusCode).toBe(200);
    });

    it('caso 191: si el código ya es de otra cuenta, genera otro', async () => {
      const otro = await autorizado();
      const { codigo: ocupado } = (await activar(otro)).json();
      const id = await autorizado();
      vi.mocked(codigos.generar).mockClear().mockReturnValueOnce(ocupado);

      const r = await activar(id);

      expect(r.statusCode).toBe(200);
      expect(r.json().codigo).not.toBe(ocupado);
      expect((await cuentaDe(id)).codigoAccesoHash).toBe(codigos.huella(r.json().codigo));
      expect((await cuentaDe(otro)).codigoAccesoHash).toBe(codigos.huella(ocupado));
    });
  });

  describe('carreras', () => {
    it('si termina el vínculo mientras se arma la lista, el tutor no recibe el nombre', async () => {
      const id = await autorizado();
      const antes = await lista();
      vi.spyOn(identidad, 'estudiantes').mockImplementationOnce(async (...datos) => {
        const { statusCode } = await app.inject({
          method: 'DELETE',
          url: `${ESTUDIANTES}/${id}/tutores/${tutor}`,
          headers: { cookie: `__Host-sesion_acceso=${deAdministrador}` },
        });
        expect(statusCode).toBe(204);
        expect((await activar(id, deAdministrador)).statusCode).toBe(200);
        return identidad.estudiantes(...datos);
      });

      expect(await lista()).toEqual(antes);
      expect(await lista()).toEqual([]);
    });

    /** La base conserva las filas de otras corridas: uno al azar podría estar ocupado. */
    async function codigoLibre(): Promise<string> {
      const codigo = codigos.generar();
      const codigoAccesoHash = codigos.huella(codigo);
      return (await db.usuario.count({ where: { codigoAccesoHash } })) ? codigoLibre() : codigo;
    }
    const con = (tx: Tx) => new GruposService(baseEn(tx), identidad);
    const activarEn = (id: string, nombre: string) => (tx: Tx) =>
      con(tx).activar(id, { nombre, edad: EDAD }, sesionDe(tutor, 'TUTOR'));

    it('caso 184: dos registros a la vez no quedan con el mismo seudónimo', async () => {
      const { seudonimo: libre } = (await registrar()).json();
      const repetido = `${libre} otra vez`;
      vi.mocked(generarSeudonimo).mockReturnValueOnce(repetido).mockReturnValueOnce(repetido);
      const otroTutor = await guardarPersona(['TUTOR']);
      const registrarEn = (de: string) => (tx: Tx) =>
        con(tx).registrarMenor({}, sesionDe(de, 'TUTOR'));
      let primero = '';

      const segundo = await enCarrera(
        db,
        async (tx) => ({ seudonimo: primero } = await registrarEn(tutor)(tx)),
        registrarEn(otroTutor),
      );

      expect(primero).toBe(repetido);
      expect(segundo.seudonimo).toMatch(/^\p{Lu}\p{Ll}+ [0-9]{4}$/u);
    });

    it('el registro previo bloquea la cuenta de quien lo hace antes que los seudónimos', async () => {
      const segundo = await enCarrera(
        db,
        (tx) => identidad.bloquear(tx, [tutor]),
        (tx) => con(tx).registrarMenor({}, sesionDe(tutor, 'TUTOR')),
        async (tx) => {
          const [libre] = await tx.$queryRaw<{ si: boolean }[]>`
            SELECT pg_try_advisory_xact_lock(${BLOQUEO_DE_SEUDONIMOS}::bigint) AS si`;
          expect(libre!.si).toBe(true);
        },
      );

      expect(segundo.id).toEqual(expect.any(String));
    });

    it('caso 191: de dos activaciones a la vez, una vale y la otra recibe 409', async () => {
      const id = await autorizado();
      const [uno, dos] = [await codigoLibre(), await codigoLibre()];
      vi.mocked(codigos.generar).mockReturnValueOnce(uno).mockReturnValueOnce(dos);

      const segunda = enCarrera(db, activarEn(id, NOMBRE), activarEn(id, 'Otra Persona'));

      await expect(segunda).rejects.toMatchObject({ status: 409, message: SIN_CAMBIOS });
      expect(await cuentaDe(id)).toMatchObject({
        nombreOSeudonimo: NOMBRE,
        codigoAccesoHash: codigos.huella(uno),
      });
      expect(await db.usuario.count({ where: { codigoAccesoHash: codigos.huella(dos) } })).toBe(0);
    });

    it('si retiran la autorización mientras se activa, la activación no la usa', async () => {
      const id = await autorizado();
      // RN-18: el retiro bloquea antes la cuenta.
      const retirar = async (tx: Tx) => {
        await identidad.bloquear(tx, [id]);
        await tx.registroAutorizacion.updateMany({
          where: { usuarioId: id },
          data: { fechaRetiro: new Date(), motivoCierre: 'RETIRO' },
        });
      };

      const activacion = enCarrera(db, retirar, activarEn(id, NOMBRE));

      await expect(activacion).rejects.toMatchObject({ status: 409, message: SIN_AUTORIZACION });
      expect((await cuentaDe(id)).estadoCuenta).toBe('PREREGISTRO_MENOR');
    });

    it('registrar la autorización bloquea también a quien la registra, en el mismo orden', async () => {
      // Su identificador es menor que el del estudiante. Si no se bloqueara al empezar, la operación
      // tendría ya la cuenta del estudiante cuando la clave foránea la hiciera esperar.
      const primero = await guardarPersona(['ADMINISTRADOR'], {
        id: `00000000${randomUUID().slice(8)}`,
      });
      const id = await previo();
      expect(primero < id).toBe(true);

      await enCarrera(
        db,
        (tx) => identidad.bloquear(tx, [primero]),
        (tx) => con(tx).registrarAutorizacion(id, firma(), sesionDe(primero, 'ADMINISTRADOR')),
        // Falla si la que espera ya tiene la cuenta del estudiante.
        (tx) => tx.$queryRaw`SELECT id FROM "Usuario" WHERE id = ${id}::uuid FOR UPDATE NOWAIT`,
      );

      expect((await cuentaDe(id)).autorizaciones).toHaveLength(1);
    });

    it('casos 188 y 191: por la API, todo a la vez y sin interbloqueos', async () => {
      const id = await previo();

      const autorizaciones = await Promise.all([autorizar(id), autorizar(id), autorizar(id)]);
      const activaciones = await Promise.all([activar(id), activar(id, deAdministrador)]);

      expect(autorizaciones.map((r) => r.statusCode).sort()).toEqual([204, 409, 409]);
      expect(activaciones.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      const { codigo } = activaciones.find((r) => r.statusCode === 200)!.json();
      expect(await cuentaDe(id)).toMatchObject({ codigoAccesoHash: codigos.huella(codigo) });
      expect((await cuentaDe(id)).autorizaciones).toHaveLength(1);
    });
  });

  describe('el estudiante que no se puede usar', () => {
    const noEncontrado = (instance: string) => ({
      type: 'about:blank',
      title: 'Recurso no encontrado',
      status: 404,
      detail: 'No encontramos a ese estudiante. Vuelva a la lista y elíjalo otra vez.',
      instance,
    });
    const suprimido = () =>
      guardarPersona(['ESTUDIANTE'], {
        estadoCuenta: 'ELIMINADA_O_ANONIMIZADA',
        esMenorEdad: true,
      });

    it('un tutor recibe el mismo 404 al activar, sea cual sea el motivo', async () => {
      const deOtro = (await registrar(await abrirSesion(await guardarPersona(['TUTOR'])))).json()
        .id;
      await autorizar(deOtro);
      const terminado = await autorizado();
      await db.vinculoTutorEstudiante.updateMany({
        where: { estudianteId: terminado },
        data: { activo: false },
      });
      const { id: sinTutor } = (await registrar(deAdministrador)).json();
      const adulto = await guardarPersona(['ESTUDIANTE']);

      for (const id of [deOtro, terminado, sinTutor, adulto, await suprimido()]) {
        const antes = await cuentaDe(id);
        const r = await activar(id);
        expect(r.json()).toEqual(noEncontrado(`${ESTUDIANTES}/${id}/activacion`));
        expect(r.statusCode).toBe(404);
        expect(await cuentaDe(id)).toEqual(antes);
      }
      const inexistente = randomUUID();
      expect((await activar(inexistente)).json()).toEqual(
        noEncontrado(`${ESTUDIANTES}/${inexistente}/activacion`),
      );
    });

    it('un administrador recibe 404 si no existe, está suprimido o no es estudiante', async () => {
      for (const id of [randomUUID(), await suprimido(), tutor]) {
        const respuestas = [
          ['activacion', await activar(id, deAdministrador)],
          ['autorizacion-acudiente', await autorizar(id)],
        ] as const;
        for (const [operacion, r] of respuestas)
          expect(r.json()).toEqual(noEncontrado(`${ESTUDIANTES}/${id}/${operacion}`));
      }
      expect((await cuentaDe(tutor)).autorizaciones).toEqual([]);
    });
  });
});
