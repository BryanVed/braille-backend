import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { inject, vi } from 'vitest';
import { ROLES } from '../../src/carga-inicial/catalogo.js';
import type { SesionVigente } from '../../src/comun/acceso.js';
import type { NombreRol } from '../../src/comun/roles.js';
import type { Configuracion } from '../../src/config/configuracion.js';
import type { MedioAcceso, Prisma } from '../../src/generated/prisma/client.js';
import { GruposService } from '../../src/grupos/grupos.service.js';
import { AUTORIZACION_DATOS } from '../../src/identidad/autorizacion-datos.js';
import { CodigosService } from '../../src/identidad/codigos.service.js';
import { IdentidadService, type DatosDeEstudiante } from '../../src/identidad/identidad.service.js';
import { SesionesService } from '../../src/identidad/sesiones.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { crearApp } from '../soporte/crear-app.js';
import { baseEn, enCarrera } from './soporte/carrera.js';

// La creación y la lista completas sobre `braille_pruebas_api`. Guarda filas: cada prueba crea sus
// personas. Los datos inválidos y el 503 se prueban en `test/estudiantes.e2e-spec.ts`.
type Tx = Prisma.TransactionClient;

const ESTUDIANTES = '/v1/estudiantes';
const NOMBRE = 'Persona Ficticia';
const EDAD = 47;
const ERROR_INTERNO = {
  type: 'about:blank',
  title: 'Error interno',
  status: 500,
  instance: ESTUDIANTES,
};
const DIA = 24 * 60 * 60_000;

describe('Cuentas de estudiantes con PostgreSQL (RF-27, RN-02, RN-04, RN-06, RN-14)', () => {
  let app: NestFastifyApplication;
  let db: PrismaService;
  let codigos: CodigosService;
  let identidad: IdentidadService;
  const registro: string[] = [];
  /** Datos que ninguna prueba puede dejar en el registro. */
  const secretos = new Set<string>();
  let tutor: string;
  let sesion: string;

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
    vi.spyOn(codigos, 'generar');
    tutor = await guardarPersona(['TUTOR']);
    sesion = await abrirSesion(tutor);
  });
  afterEach(() => {
    for (const { value } of vi.mocked(codigos.generar).mock.results) secretos.add(String(value));
    vi.restoreAllMocks();
    // Caso 165.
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
  const vincular = (estudianteId: string, tutorId = tutor, activo = true) =>
    db.vinculoTutorEstudiante.create({
      data: { tutorId, estudianteId, fechaAsignacion: new Date(), activo },
    });

  async function abrirSesion(usuarioId: string, medio: MedioAcceso = 'CONTRASENA') {
    const token = await app.get(SesionesService, { strict: false }).abrir(db, { usuarioId, medio });
    secretos.add(token!);
    return token!;
  }

  const datosDe = (cambios: Partial<DatosDeEstudiante> = {}): DatosDeEstudiante => ({
    nombre: NOMBRE,
    edad: EDAD,
    autorizacion: { confirmada: true, version: AUTORIZACION_DATOS.version },
    ...cambios,
  });
  const crear = (cambios?: Partial<DatosDeEstudiante>, token: string | undefined = sesion) =>
    app.inject({
      method: 'POST',
      url: ESTUDIANTES,
      payload: datosDe(cambios),
      headers: token ? { cookie: `__Host-sesion_acceso=${token}` } : {},
    });
  const pedirLista = (token = sesion, headers: Record<string, string> = {}) =>
    app.inject({
      method: 'GET',
      url: ESTUDIANTES,
      headers: { cookie: `__Host-sesion_acceso=${token}`, ...headers },
    });
  async function lista(token = sesion): Promise<{ id: string; [dato: string]: unknown }[]> {
    const r = await pedirLista(token);
    expect(r.statusCode).toBe(200);
    return r.json();
  }

  const cuentaDe = (id: string) =>
    db.usuario.findUniqueOrThrow({
      where: { id },
      include: {
        roles: { include: { rol: true } },
        autorizaciones: true,
        preferencia: true,
        vinculosComoEstudiante: true,
        tokensRecuperacion: true,
        sesionesAcceso: true,
      },
    });
  /** Todo lo que una persona dejó en la base al crear estudiantes. */
  const huellasDe = async (quien = tutor) => [
    await db.usuario.count({ where: { creadoPorId: quien } }),
    await db.usuarioRol.count({ where: { asignadoPorId: quien } }),
    await db.registroAutorizacion.count({ where: { registradoPorId: quien } }),
    await db.preferenciaEstudiante.count({ where: { usuario: { creadoPorId: quien } } }),
    await db.vinculoTutorEstudiante.count({ where: { tutorId: quien } }),
  ];

  describe('crear a un estudiante adulto', () => {
    it('caso 144: queda activo, con su rol, su autorización, su código y el vínculo', async () => {
      const antes = Date.now();

      const r = await crear({ nombre: ` ${NOMBRE} ` });

      expect(r.statusCode).toBe(201);
      expect(r.json()).toEqual({
        id: expect.any(String),
        nombre: NOMBRE,
        codigo: expect.stringMatching(/^[0-9]{6}$/),
      });
      const cuenta = await cuentaDe(r.json().id);
      expect(cuenta).toMatchObject({
        nombreOSeudonimo: NOMBRE,
        correo: null,
        contrasenaHash: null,
        codigoAccesoHash: codigos.huella(r.json().codigo),
        intentosFallidosCodigo: 0,
        bloqueadoHasta: null,
        estadoCuenta: 'ACTIVA',
        edadDeclarada: EDAD,
        esMenorEdad: false,
        esAutoregistro: false,
        esCuentaPrueba: false,
        seudonimoInvestigacion: null,
        roles: [{ rol: { nombre: 'estudiante' } }],
        vinculosComoEstudiante: [{ tutorId: tutor, activo: true }],
        tokensRecuperacion: [],
        sesionesAcceso: [],
      });
      for (const fecha of [
        cuenta.fechaRegistro,
        cuenta.roles[0]!.fechaAsignacion,
        cuenta.autorizaciones[0]!.fechaOtorgamiento,
        cuenta.preferencia!.actualizadoEn,
        cuenta.vinculosComoEstudiante[0]!.fechaAsignacion,
      ]) {
        expect(fecha.getTime()).toBeGreaterThanOrEqual(antes);
        expect(fecha.getTime()).toBeLessThanOrEqual(Date.now());
      }
      expect(await huellasDe()).toEqual([1, 1, 1, 1, 1]);
    });

    it.each([18, 120])('caso 144: admite %i años', async (edad) => {
      const r = await crear({ edad });

      expect(r.statusCode).toBe(201);
      expect(await cuentaDe(r.json().id)).toMatchObject({
        edadDeclarada: edad,
        esMenorEdad: false,
      });
    });

    it.each<[string, NombreRol[]]>([
      ['un administrador', ['ADMINISTRADOR']],
      ['quien es tutor y administrador', ['TUTOR', 'ADMINISTRADOR']],
    ])('caso 145: si lo crea %s, queda sin tutor', async (_caso, roles) => {
      const administrador = await guardarPersona(roles);

      const r = await crear({}, await abrirSesion(administrador));

      expect(r.statusCode).toBe(201);
      expect((await cuentaDe(r.json().id)).vinculosComoEstudiante).toEqual([]);
      expect(await huellasDe(administrador)).toEqual([1, 1, 1, 1, 0]);
      expect(await lista()).toEqual([]);
    });

    it('caso 146: queda quién lo creó, asignó el rol y registró la autorización', async () => {
      const { id } = (await crear()).json();

      expect(await cuentaDe(id)).toMatchObject({
        creadoPorId: tutor,
        roles: [{ asignadoPorId: tutor }],
        autorizaciones: [
          {
            tipo: 'TRATAMIENTO_DATOS',
            otorgadoPor: 'TITULAR',
            versionFormato: AUTORIZACION_DATOS.version,
            registradoPorId: tutor,
            vigenteHasta: null,
            fechaRetiro: null,
            observaciones: null,
          },
        ],
      });
    });

    it('caso 147: empieza con las preferencias iniciales', async () => {
      const { id } = (await crear()).json();

      expect((await cuentaDe(id)).preferencia).toEqual({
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
      });
    });

    it('casos 148 y 149: sin la autorización vigente, o con menos de 18 años, no guarda nada', async () => {
      const respuestas = [
        await crear({ autorizacion: { confirmada: true, version: 'anterior' } }),
        await crear({ edad: 17 }),
      ];

      expect(respuestas.map((r) => r.statusCode)).toEqual([400, 400]);
      expect(await huellasDe()).toEqual([0, 0, 0, 0, 0]);
    });

    it('caso 151: dos estudiantes pueden llamarse igual', async () => {
      const [una, otra] = [await crear(), await crear()];

      expect([una.statusCode, otra.statusCode]).toEqual([201, 201]);
      expect(una.json().id).not.toBe(otra.json().id);
      expect((await lista()).map(({ nombre }) => nombre)).toEqual([NOMBRE, NOMBRE]);
    });

    it('caso 152: si falla el último paso con otro dato repetido, responde 500 sin nada a medias', async () => {
      const crearDeVerdad = identidad.crearEstudiante.bind(identidad);
      vi.spyOn(identidad, 'crearEstudiante').mockImplementation(async (tx, ...datos) => {
        const estudianteId = await crearDeVerdad(tx, ...datos);
        const vinculo = { tutorId: tutor, estudianteId, fechaAsignacion: new Date() };
        await tx.vinculoTutorEstudiante.create({ data: vinculo });
        return estudianteId;
      });

      const r = await crear();

      expect(r.statusCode).toBe(500);
      expect(r.json()).toEqual(ERROR_INTERNO);
      // No es el código: no lo intenta otra vez.
      expect(identidad.crearEstudiante).toHaveBeenCalledTimes(1);
      expect(registro.join('\n')).toContain('POST /v1/estudiantes');
      expect(await huellasDe()).toEqual([0, 0, 0, 0, 0]);

      vi.mocked(identidad.crearEstudiante).mockRestore();
      expect((await crear()).statusCode).toBe(201);
    });

    it.each<[string, number, () => Promise<string>]>([
      ['sin sesión', 401, () => Promise.resolve('')],
      [
        'con sesión de estudiante',
        403,
        async () => abrirSesion(await guardarPersona(['ESTUDIANTE']), 'CODIGO'),
      ],
      [
        'un tutor que entró con su código de estudiante',
        403,
        async () => abrirSesion(await guardarPersona(['ESTUDIANTE', 'TUTOR']), 'CODIGO'),
      ],
    ])('caso 154: %s recibe %i y no crea nada', async (_caso, estado, preparar) => {
      const token = await preparar();
      vi.spyOn(identidad, 'crearEstudiante');

      expect((await crear({}, token)).statusCode).toBe(estado);
      expect((await pedirLista(token)).statusCode).toBe(estado);
      expect(identidad.crearEstudiante).not.toHaveBeenCalled();
    });
  });

  describe('el código', () => {
    /** La base conserva las filas de otras corridas: uno al azar podría estar ocupado. */
    async function codigoLibre(): Promise<string> {
      const codigo = codigos.generar();
      const codigoAccesoHash = codigos.huella(codigo);
      return (await db.usuario.count({ where: { codigoAccesoHash } })) ? codigoLibre() : codigo;
    }

    /** Un código que ya es de otra cuenta. */
    async function codigoOcupado(): Promise<string> {
      return (await crear()).json().codigo;
    }

    it('caso 157: si ya es de otra cuenta, genera otro sin que se note', async () => {
      const ocupado = await codigoOcupado();
      const libre = await codigoLibre();
      vi.mocked(codigos.generar).mockClear();
      for (let veces = 0; veces < 4; veces++)
        vi.mocked(codigos.generar).mockReturnValueOnce(ocupado);
      vi.mocked(codigos.generar).mockReturnValueOnce(libre);

      const r = await crear();

      expect(r.statusCode).toBe(201);
      expect(r.json().codigo).toBe(libre);
      expect(codigos.generar).toHaveBeenCalledTimes(5);
      expect((await cuentaDe(r.json().id)).codigoAccesoHash).toBe(codigos.huella(r.json().codigo));
      expect(await huellasDe()).toEqual([2, 2, 2, 2, 2]);
    });

    it('caso 157: tras 5 intentos fallidos responde 500 y no crea nada', async () => {
      const ocupado = await codigoOcupado();
      vi.mocked(codigos.generar).mockClear().mockReturnValue(ocupado);

      const r = await crear();

      expect(r.statusCode).toBe(500);
      expect(r.json()).toEqual(ERROR_INTERNO);
      expect(codigos.generar).toHaveBeenCalledTimes(5);
      expect(await huellasDe()).toEqual([1, 1, 1, 1, 1]);
    });

    it('caso 158: si dos creaciones obtienen el mismo, la segunda espera y toma otro', async () => {
      const repetido = await codigoLibre();
      vi.mocked(codigos.generar).mockReturnValueOnce(repetido).mockReturnValueOnce(repetido);
      const crearCon = (base: PrismaService) =>
        new GruposService(base, identidad).crearEstudiante(datosDe(), {
          usuario: { id: tutor, nombre: 'Ana' },
          roles: ['TUTOR'],
        } as SesionVigente);
      let primera: { id: string; codigo: string } | undefined;

      const segunda = await enCarrera(
        db,
        async (tx) => void (primera = await crearCon(baseEn(tx))),
        (tx) => crearCon(soloLaPrimeraVezEn(tx)),
      );

      expect(primera!.codigo).toBe(repetido);
      expect(segunda.codigo).not.toBe(repetido);
      for (const { id, codigo } of [primera!, segunda])
        expect((await cuentaDe(id)).codigoAccesoHash).toBe(codigos.huella(codigo));
      expect(await huellasDe()).toEqual([2, 2, 2, 2, 2]);
    });

    /**
     * El primer intento corre en la transacción que controla `enCarrera`, y PostgreSQL la aborta. Los
     * siguientes abren la suya, como en la API.
     */
    function soloLaPrimeraVezEn(tx: Tx): PrismaService {
      const base = baseEn(tx);
      let usada = false;
      return new Proxy(db, {
        get(real, nombre) {
          const de = nombre === '$transaction' && !usada ? base : real;
          if (nombre === '$transaction') usada = true;
          const valor: unknown = Reflect.get(de, nombre);
          return typeof valor === 'function' ? valor.bind(de) : valor;
        },
      });
    }

    it('caso 158: por la API, cinco creaciones simultáneas quedan con códigos distintos', async () => {
      const repetido = await codigoLibre();
      for (let veces = 0; veces < 5; veces++)
        vi.mocked(codigos.generar).mockReturnValueOnce(repetido);

      const respuestas = await Promise.all(Array.from({ length: 5 }, () => crear()));

      expect(respuestas.map((r) => r.statusCode)).toEqual([201, 201, 201, 201, 201]);
      const entregados = respuestas.map((r) => r.json().codigo);
      expect(new Set(entregados).size).toBe(5);
      expect(entregados).toContain(repetido);
      expect(await huellasDe()).toEqual([5, 5, 5, 5, 5]);
    });

    it('casos 156 y 159: solo está en la respuesta que lo crea, que ninguna caché guarda', async () => {
      const r = await crear();

      const { id, codigo } = r.json();
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.headers).not.toHaveProperty('set-cookie');
      const cuenta = await cuentaDe(id);
      expect(cuenta.codigoAccesoHash).toMatch(/^[0-9a-f]{64}$/);
      // Los identificadores al azar podrían contener las mismas seis cifras.
      const { codigoAccesoHash, ...guardado } = cuenta;
      expect(Object.values(guardado)).not.toContain(codigo);
      const consulta = await pedirLista();
      expect(consulta.headers['cache-control']).toBe('no-store');
      for (const dato of [`"${codigo}"`, codigoAccesoHash!])
        expect(consulta.body).not.toContain(dato);
      expect(r.body).not.toContain(codigoAccesoHash);
    });
  });

  describe('la lista', () => {
    it('caso 161: un tutor ve solo a los estudiantes con un vínculo activo con él', async () => {
      expect(await lista()).toEqual([]);
      const { id } = (await crear()).json();
      const otroTutor = await guardarPersona(['TUTOR']);
      await vincular(await guardarPersona(['ESTUDIANTE']), tutor, false);
      const ajeno = await guardarPersona(['ESTUDIANTE']);
      await vincular(ajeno, otroTutor);
      await guardarPersona(['ESTUDIANTE'], { creadoPor: { connect: { id: tutor } } });

      expect(await lista()).toEqual([
        { id, nombre: NOMBRE, estado: 'ACTIVA', esMenorDeEdad: false },
      ]);
      expect((await lista(await abrirSesion(otroTutor))).map((e) => e.id)).toEqual([ajeno]);
    });

    it('caso 162: un administrador ve a todos los estudiantes, con sus tutores', async () => {
      const { id: conTutor } = (await crear()).json();
      const otroTutor = await guardarPersona(['TUTOR'], { nombreOSeudonimo: 'Beatriz' });
      await vincular(conTutor, otroTutor);
      const tutorSuprimido = await guardarPersona(['TUTOR'], {
        nombreOSeudonimo: 'Cuenta suprimida',
        estadoCuenta: 'ELIMINADA_O_ANONIMIZADA',
      });
      await vincular(conTutor, tutorSuprimido);
      const sinTutor = await guardarPersona(['ESTUDIANTE'], { esCuentaPrueba: true });
      await vincular(sinTutor, tutor, false);
      const conDosRoles = await guardarPersona(['ESTUDIANTE', 'TUTOR']);
      const suprimida = await guardarPersona(['ESTUDIANTE'], {
        nombreOSeudonimo: 'Cuenta suprimida',
        estadoCuenta: 'ELIMINADA_O_ANONIMIZADA',
      });
      await vincular(suprimida);
      const administrador = await guardarPersona(['ADMINISTRADOR', 'TUTOR']);

      const todos = await lista(await abrirSesion(administrador));

      const de = (quien: string) => todos.find(({ id }) => id === quien);
      expect(de(conTutor)).toEqual({
        id: conTutor,
        nombre: NOMBRE,
        estado: 'ACTIVA',
        esMenorDeEdad: false,
        esCuentaDePrueba: false,
        tutores: [
          { id: tutor, nombre: 'Ana' },
          { id: otroTutor, nombre: 'Beatriz' },
        ],
      });
      expect(de(sinTutor)).toMatchObject({ esCuentaDePrueba: true, tutores: [] });
      expect(de(conDosRoles)).toBeDefined();
      for (const quien of [suprimida, tutor, otroTutor, administrador])
        expect(de(quien)).toBeUndefined();
      // El tutor tampoco ve la suprimida, aunque su vínculo siga activo.
      expect((await lista()).map((e) => e.id)).toEqual([conTutor]);
    });

    it('va por nombre y, si se repite, siempre en el mismo orden', async () => {
      for (const nombre of ['Carlos', 'Ana', 'Beatriz', 'Ana']) await crear({ nombre });

      const primera = await lista();

      expect(primera.map(({ nombre }) => nombre)).toEqual(['Ana', 'Ana', 'Beatriz', 'Carlos']);
      expect(await lista()).toEqual(primera);
    });

    it('dice si un registro previo ya tiene la autorización vigente del acudiente', async () => {
      const ahora = new Date();
      const autorizacion = {
        tipo: 'TRATAMIENTO_DATOS',
        otorgadoPor: 'ACUDIENTE',
        versionFormato: 'ficticia',
        fechaOtorgamiento: ahora,
      } as const;
      const registroPrevio = async (
        cambios?: Partial<Prisma.RegistroAutorizacionCreateWithoutUsuarioInput>,
      ) => {
        const id = await guardarPersona(['ESTUDIANTE'], {
          esMenorEdad: true,
          estadoCuenta: 'PREREGISTRO_MENOR',
          ...(cambios && { autorizaciones: { create: { ...autorizacion, ...cambios } } }),
        });
        await vincular(id);
        return id;
      };
      const casos: [string, boolean][] = [
        [await registroPrevio(), false],
        [await registroPrevio({}), true],
        [await registroPrevio({ vigenteHasta: new Date(ahora.getTime() + 2 * DIA) }), true],
        [await registroPrevio({ vigenteHasta: new Date(ahora.getTime() - 2 * DIA) }), false],
        [await registroPrevio({ fechaRetiro: ahora, motivoCierre: 'RETIRO' }), false],
        [await registroPrevio({ tipo: 'TERMINOS_USO' }), false],
        [await registroPrevio({ otorgadoPor: 'TITULAR' }), false],
      ];

      const propios = await lista();

      expect(propios).toHaveLength(casos.length);
      for (const [id, tieneAutorizacion] of casos)
        expect(propios).toContainEqual({
          id,
          nombre: 'Ana',
          estado: 'REGISTRO_PREVIO',
          esMenorDeEdad: true,
          tieneAutorizacion,
        });
    });

    it('caso 163: no trae el código, la huella, el correo, la edad ni los ajustes', async () => {
      const { id } = (await crear()).json();
      await db.usuario.update({
        where: { id },
        data: { correo: `${id}@ejemplo.test`, seudonimoInvestigacion: id.slice(0, 30) },
      });
      const administrador = await abrirSesion(await guardarPersona(['ADMINISTRADOR']));

      const [propio] = await lista();
      const visto = (await lista(administrador)).find((e) => e.id === id)!;

      expect(Object.keys(propio!)).toEqual(['id', 'nombre', 'estado', 'esMenorDeEdad']);
      expect(Object.keys(visto)).toEqual([
        'id',
        'nombre',
        'estado',
        'esMenorDeEdad',
        'esCuentaDePrueba',
        'tutores',
      ]);
    });

    it('caso 164: abierta desde un enlace de otro sitio, no extiende la sesión', async () => {
      const entrada = new Date(Date.now() - 10 * 60_000);
      await db.sesionAcceso.updateMany({
        where: { usuarioId: tutor },
        data: {
          creadaEn: entrada,
          ultimaActividadEn: entrada,
          venceEn: new Date(entrada.getTime() + DIA),
        },
      });
      const actividad = async () =>
        (await db.sesionAcceso.findFirstOrThrow({ where: { usuarioId: tutor } })).ultimaActividadEn;

      const ajena = await pedirLista(sesion, { 'sec-fetch-site': 'cross-site' });
      expect(ajena.statusCode).toBe(200);
      expect(await actividad()).toEqual(entrada);

      await pedirLista(sesion, { 'sec-fetch-site': 'same-site' });
      expect((await actividad()).getTime()).toBeGreaterThan(entrada.getTime());
    });
  });
});
