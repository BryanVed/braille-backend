import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { inject, vi } from 'vitest';
import { ROLES } from '../../src/carga-inicial/catalogo.js';
import type { SesionVigente } from '../../src/comun/acceso.js';
import type { NombreRol } from '../../src/comun/roles.js';
import type { Configuracion } from '../../src/config/configuracion.js';
import { ContenidosService } from '../../src/contenidos/contenidos.service.js';
import type { Prisma } from '../../src/generated/prisma/client.js';
import { GruposDeTutorService } from '../../src/grupos/grupos-de-tutor.service.js';
import { GruposService } from '../../src/grupos/grupos.service.js';
import { IdentidadService } from '../../src/identidad/identidad.service.js';
import { SesionesService } from '../../src/identidad/sesiones.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { CodigosDeSesion } from '../../src/progreso/codigos-de-sesion.js';
import { SesionesPracticaService } from '../../src/progreso/sesiones-practica.service.js';
import { crearApp } from '../soporte/crear-app.js';
import { baseEn, enCarrera } from './soporte/carrera.js';

// La sesión guiada, sobre `braille_pruebas_api`. Guarda filas: cada prueba crea sus personas. Los datos
// inválidos se prueban en `test/sesion-guiada.e2e-spec.ts`.
const PRACTICAS = '/v1/sesiones-practica';
const NOMBRE = 'Persona Ficticia';
const SIN_ESTUDIANTE = 'No encontramos a ese estudiante. Vuelva a la lista y elíjalo otra vez.';
const SIN_GRUPO = 'No encontramos ese grupo. Vuelva a la lista de grupos y elíjalo otra vez.';
const SIN_PRACTICA = 'Esta práctica ya no está disponible. Vuelva a la lista de estudiantes.';
const TERMINADA =
  'Esta práctica ya terminó. Vuelva a la lista de estudiantes y abra una práctica nueva.';
const NO_SE_ABRIO =
  'No se pudo abrir la práctica. Vuelva a la lista de estudiantes e inténtelo otra vez.';
const HACE_MUCHO = new Date(0);
const MINUTO = 60_000;
const SUPRIMIDA = {
  estadoCuenta: 'ELIMINADA_O_ANONIMIZADA',
  nombreOSeudonimo: 'Cuenta suprimida',
} as const;
type Tx = Prisma.TransactionClient;

describe('Sesión guiada con PostgreSQL (RF-45, RF-39a, RF-29)', () => {
  let app: NestFastifyApplication;
  let db: PrismaService;
  let identidad: IdentidadService;
  let codigos: CodigosDeSesion;
  let series: string;
  const registro: string[] = [];
  let administrador: string;
  let tutor: string;
  let otroTutor: string;
  let estudiante: string;
  let grupo: string;
  let deTutor: string;
  let deOtroTutor: string;

  beforeAll(async () => {
    db = new PrismaService({ urlBaseDeDatos: inject('urlBaseDePruebasApi') } as Configuracion);
    app = await crearApp({ base: db, registro });
    identidad = app.get(IdentidadService, { strict: false });
    codigos = app.get(CodigosDeSesion, { strict: false });
    ({ id: series } = await db.metodologia.findFirstOrThrow({ where: { esPredeterminada: true } }));
  });
  afterAll(() => app?.close());
  beforeEach(async () => {
    registro.length = 0;
    vi.spyOn(codigos, 'generar');
    administrador = await guardarPersona(['ADMINISTRADOR']);
    tutor = await guardarPersona(['TUTOR']);
    otroTutor = await guardarPersona(['TUTOR']);
    estudiante = await guardarPersona(['ESTUDIANTE']);
    grupo = await guardarGrupo('Grupo A');
    deTutor = await entrar(tutor);
    deOtroTutor = await entrar(otroTutor);
  });
  afterEach(() => {
    const secretos = vi.mocked(codigos.generar).mock.results.map(({ value }) => String(value));
    vi.restoreAllMocks();
    // Caso 293.
    for (const dato of [NOMBRE, ...secretos]) expect(registro.join('\n')).not.toContain(dato);
  });

  /** Una persona que ya tiene cuenta, sin pasar por la API. */
  async function guardarPersona(
    roles: NombreRol[],
    cambios: Partial<Prisma.UsuarioCreateInput> = {},
  ): Promise<string> {
    const ahora = new Date();
    const { id } = await db.usuario.create({
      data: {
        nombreOSeudonimo: NOMBRE,
        esMenorEdad: false,
        estadoCuenta: 'ACTIVA',
        fechaRegistro: ahora,
        roles: {
          create: roles.map((rol) => ({
            rolId: ROLES.find((r) => r.nombre === rol.toLowerCase())!.id,
            fechaAsignacion: ahora,
          })),
        },
        preferencia: { create: { actualizadoEn: HACE_MUCHO } },
        ...cambios,
      },
    });
    return id;
  }
  const registroPrevio = () =>
    guardarPersona(['ESTUDIANTE'], { esMenorEdad: true, estadoCuenta: 'PREREGISTRO_MENOR' });
  const cuentaDePrueba = () => guardarPersona(['ESTUDIANTE'], { esCuentaPrueba: true });

  const guardarMetodologia = async (): Promise<{ id: string; nombre: string }> =>
    db.metodologia.create({
      data: { nombre: `Ficticia ${randomUUID()}`, fuente: 'x', esPredeterminada: false },
      select: { id: true, nombre: true },
    });
  async function guardarGrupo(
    nombre: string,
    tutorId = tutor,
    metodologiaId = series,
  ): Promise<string> {
    const { id } = await db.grupo.create({
      data: { nombre, tutorId, metodologiaId, fechaCreacion: new Date() },
    });
    return id;
  }
  const vincular = (estudianteId = estudiante, tutorId = tutor) =>
    db.vinculoTutorEstudiante.create({
      data: { tutorId, estudianteId, fechaAsignacion: HACE_MUCHO },
    });
  const meter = (grupoId = grupo, usuarioId = estudiante, activo = true) =>
    db.miembroGrupo.create({ data: { grupoId, usuarioId, fechaIngreso: HACE_MUCHO, activo } });
  const suprimir = (id = estudiante) => db.usuario.update({ where: { id }, data: SUPRIMIDA });

  async function entrar(usuarioId: string): Promise<string> {
    const sesiones = app.get(SesionesService, { strict: false });
    return (await sesiones.abrir(db, { usuarioId, medio: 'CONTRASENA' }))!;
  }
  const sesionDe = (id: string, ...roles: NombreRol[]) =>
    ({ usuario: { id, nombre: NOMBRE }, roles }) as SesionVigente;

  type Metodo = 'GET' | 'POST' | 'PATCH' | 'DELETE';
  const pedir = (method: Metodo, url: string, token: string, payload?: object) =>
    app.inject({ method, url, payload, headers: { cookie: `__Host-sesion_acceso=${token}` } });
  type Cambios = Record<string, unknown>;
  const datos = (cambios: Cambios = {}) => ({
    id: randomUUID() as string,
    estudianteId: estudiante,
    modoNarracion: 'VOZ_SITIO' as const,
    ...cambios,
  });
  const abrir = (cambios: Cambios = {}, token = deTutor) =>
    pedir('POST', PRACTICAS, token, datos(cambios));
  const ver = (id: string, token = deTutor) => pedir('GET', `${PRACTICAS}/${id}`, token);
  const avisar = (id: string, token = deTutor) =>
    pedir('POST', `${PRACTICAS}/${id}/actividad`, token);
  const cerrar = (id: string, token = deTutor) => pedir('POST', `${PRACTICAS}/${id}/cierre`, token);
  const desconectar = (id: string, token = deTutor, total = 1) =>
    pedir('POST', `${PRACTICAS}/${id}/desconexiones`, token, { total });
  const ajustar = (id: string, token = deTutor, ajustes: Cambios = { tiempoCierreS: 9 }) =>
    pedir('PATCH', `${PRACTICAS}/${id}`, token, ajustes);
  /** Todas las que dejan de servir al perder el acceso. Cerrar es la excepción. */
  const SIN_CERRAR = [ver, avisar, desconectar, ajustar];
  /** Abre una práctica y devuelve su identificador. */
  async function abierta(cambios: Cambios = {}, token = deTutor): Promise<string> {
    const r = await abrir(cambios, token);
    expect(r.statusCode).toBe(201);
    return r.json().id;
  }

  const preferencias = (usuarioId = estudiante) =>
    db.preferenciaEstudiante.findUniqueOrThrow({ where: { usuarioId } });
  const quitarRol = (usuarioId: string, rol: NombreRol) =>
    db.usuarioRol.deleteMany({ where: { usuarioId, rol: { nombre: rol.toLowerCase() } } });
  const guardada = (id: string) => db.sesionPractica.findUniqueOrThrow({ where: { id } });
  const practicasDe = (estudianteId = estudiante) =>
    db.sesionPractica.findMany({ where: { estudianteId }, orderBy: { fechaInicio: 'asc' } });
  /** Como si hubiera empezado hace dos horas y su última actividad fuera de hace esos minutos. */
  async function envejecer(id: string, minutos: number): Promise<Date> {
    const ultimaActividadEn = new Date(Date.now() - minutos * MINUTO);
    const fechaInicio = new Date(Date.now() - 120 * MINUTO);
    await db.sesionPractica.update({ where: { id }, data: { fechaInicio, ultimaActividadEn } });
    return ultimaActividadEn;
  }
  const quitarVinculos = () =>
    db.vinculoTutorEstudiante.updateMany({
      where: { estudianteId: estudiante, tutorId: tutor },
      data: { activo: false },
    });

  const problema = (r: { statusCode: number; json: () => object }) => {
    const { status, detail, motivo } = r.json() as Record<string, unknown>;
    expect(r.statusCode).toBe(status);
    return motivo === undefined ? [status, detail] : [status, detail, motivo];
  };
  const esReciente = (fecha: Date | null, antes: number) => {
    expect(fecha!.getTime()).toBeGreaterThanOrEqual(antes);
    expect(fecha!.getTime()).toBeLessThanOrEqual(Date.now());
  };

  describe('abrir', () => {
    it('caso 240: con vínculo y sin grupo, queda a nombre del estudiante', async () => {
      await vincular();
      const antes = Date.now();
      const id = randomUUID();

      const r = await abrir({ id });

      expect(r.statusCode).toBe(201);
      const fila = await guardada(id);
      expect(fila).toMatchObject({
        estudianteId: estudiante,
        tipo: 'GUIADA',
        finalidad: 'ORDINARIA',
        abiertaPorId: tutor,
        tutorAcompananteId: null,
        habilitacionAutonomaId: null,
        metodologiaId: series,
        grupoId: null,
        tiempoCierreS: null,
        desconexiones: 0,
        fechaFin: null,
        finEstimado: false,
      });
      esReciente(fila.fechaInicio, antes);
      expect(fila.ultimaActividadEn).toEqual(fila.fechaInicio);
    });

    it('caso 241: responde lo acordado y nada más', async () => {
      await vincular();
      await db.preferenciaEstudiante.update({
        where: { usuarioId: estudiante },
        data: {
          modoEscritura: 'SIMULTANEO',
          orientacionBotones: 'DIRECTA',
          tiempoCierreS: 7,
          anunciarPunto: false,
          altoContraste: true,
        },
      });
      const id = randomUUID();

      const r = await abrir({ id });

      const { codigoSesion, fechaInicio } = await guardada(id);
      const { nombre } = await db.metodologia.findUniqueOrThrow({ where: { id: series } });
      const { transcurridoMs, ...cuerpo } = r.json();
      expect(cuerpo).toEqual({
        id,
        codigo: codigoSesion,
        finalidad: 'ORDINARIA',
        estudiante: { id: estudiante, nombre: NOMBRE },
        metodologia: { id: series, nombre },
        preferencias: {
          modoNarracion: 'VOZ_SITIO',
          modoEscritura: 'SIMULTANEO',
          orientacionBotones: 'DIRECTA',
          tiempoCierreS: 7,
          anunciarPunto: false,
        },
        desconexiones: 0,
        inicio: fechaInicio.toISOString(),
        terminada: false,
        // Su contenido se prueba en `avance.bd-spec.ts`.
        avance: expect.any(Array),
      });
      expect(transcurridoMs).toBeGreaterThanOrEqual(0);
      expect(transcurridoMs).toBeLessThan(MINUTO);
    });

    it.each([
      ['tiene vínculo', true],
      ['no tiene vínculo', false],
    ])('caso 242: en un solo grupo, rige ese, si %s', async (_caso, conVinculo) => {
      const metodologia = await guardarMetodologia();
      const suyo = await guardarGrupo('Grupo B', tutor, metodologia.id);
      if (conVinculo) await vincular();
      await meter(suyo);
      await meter(grupo, estudiante, false);

      const r = await abrir();

      expect(r.statusCode).toBe(201);
      expect(r.json()).toMatchObject({ grupo: { id: suyo, nombre: 'Grupo B' }, metodologia });
      expect(await guardada(r.json().id)).toMatchObject({
        grupoId: suyo,
        metodologiaId: metodologia.id,
      });
    });

    it('caso 243: en dos grupos, pregunta con cuál', async () => {
      await meter();
      await meter(await guardarGrupo('Grupo B'));

      expect(problema(await abrir())).toEqual([
        409,
        'El estudiante está en varios de sus grupos. Elija con cuál va a practicar.',
        'ELEGIR_GRUPO',
      ]);
      expect(await practicasDe()).toEqual([]);
    });

    it('caso 244: en dos grupos, rige el elegido', async () => {
      const metodologia = await guardarMetodologia();
      const elegido = await guardarGrupo('Grupo B', tutor, metodologia.id);
      await meter();
      await meter(elegido);

      const r = await abrir({ grupoId: elegido.toUpperCase() });

      expect(r.statusCode).toBe(201);
      expect(r.json()).toMatchObject({ grupo: { id: elegido }, metodologia });
    });

    it('caso 245: los grupos de otros tutores no cuentan ni se mencionan', async () => {
      await vincular();
      for (const nombre of ['Grupo ajeno 1', 'Grupo ajeno 2'])
        await meter(await guardarGrupo(nombre, otroTutor));

      const r = await abrir();

      expect(r.statusCode).toBe(201);
      expect(r.json()).not.toHaveProperty('grupo');
      expect(r.body).not.toContain('ajeno');
    });

    it.each([
      ['no está en ningún otro del tutor', false],
      ['está en otro del tutor, que tampoco se elige por su cuenta', true],
    ])('casos 246 y 247: grupo ajeno, inexistente o sin él, y %s', async (_caso, conOtro) => {
      const ajeno = await guardarGrupo('Grupo ajeno', otroTutor);
      const nuncaEstuvo = await guardarGrupo('Grupo B');
      await vincular();
      await meter(ajeno);
      await meter(grupo, estudiante, false);
      if (conOtro) await meter(await guardarGrupo('Grupo C'));
      const NO_ESTA =
        'El estudiante no está en ese grupo. Vuelva a la lista de estudiantes y abra la práctica otra vez.';

      for (const grupoId of [ajeno, randomUUID()])
        expect(problema(await abrir({ grupoId }))).toEqual([404, SIN_GRUPO]);
      for (const grupoId of [grupo, nuncaEstuvo])
        expect(problema(await abrir({ grupoId }))).toEqual([409, NO_ESTA]);
      expect(await practicasDe()).toEqual([]);
    });

    it('caso 248: con quien no es su estudiante, siempre el mismo 404', async () => {
      const suprimida = await guardarPersona(['ESTUDIANTE'], SUPRIMIDA);
      const sinRol = await guardarPersona(['TUTOR']);
      const conDosRoles = await guardarPersona(['TUTOR', 'ESTUDIANTE']);
      for (const id of [suprimida, sinRol]) await vincular(id);
      await vincular(estudiante, otroTutor);
      const propio = await guardarGrupo('Grupo propio', conDosRoles);
      const ajenos = [
        estudiante,
        randomUUID(),
        suprimida,
        sinRol,
        await registroPrevio(),
        await cuentaDePrueba(),
      ];

      for (const estudianteId of ajenos)
        for (const grupoId of [undefined, grupo])
          expect(problema(await abrir({ estudianteId, grupoId }))).toEqual([404, SIN_ESTUDIANTE]);
      const suya = { estudianteId: conDosRoles, grupoId: propio };
      expect(problema(await abrir(suya, await entrar(conDosRoles)))).toEqual([404, SIN_ESTUDIANTE]);
      for (const id of [...ajenos, conDosRoles]) expect(await practicasDe(id)).toEqual([]);
    });

    it.each([
      ['sin la autorización', false],
      ['con la autorización registrada', true],
    ])('caso 249: un registro previo %s debe activarse primero', async (_caso, autorizado) => {
      const estudianteId = await registroPrevio();
      await vincular(estudianteId);
      if (autorizado)
        await db.registroAutorizacion.create({
          data: {
            usuarioId: estudianteId,
            tipo: 'TRATAMIENTO_DATOS',
            otorgadoPor: 'ACUDIENTE',
            versionFormato: 'v1',
            fechaOtorgamiento: HACE_MUCHO,
          },
        });

      expect(problema(await abrir({ estudianteId }))).toEqual([
        409,
        'El estudiante todavía no tiene la cuenta activa. Actívela primero.',
      ]);
      expect(await practicasDe(estudianteId)).toEqual([]);
    });

    it('caso 250: con un menor ya activado, igual que con un adulto', async () => {
      const estudianteId = await guardarPersona(['ESTUDIANTE'], { esMenorEdad: true });
      await vincular(estudianteId);

      const r = await abrir({ estudianteId });

      expect(r.statusCode).toBe(201);
      expect(r.body).not.toMatch(/menor|edad/i);
    });

    it('caso 251: a quien también es administrador se le dice por qué no', async () => {
      const persona = await guardarPersona(['TUTOR', 'ADMINISTRADOR', 'ESTUDIANTE']);
      const token = await entrar(persona);
      const NO_ESTA_A_SU_CARGO =
        'Ese estudiante no está a su cargo. Asígnese primero como su tutor y después abra la práctica.';
      const esperadas: [string, unknown[]][] = [
        [estudiante, [409, NO_ESTA_A_SU_CARGO]],
        // Primero el cargo y después el registro previo.
        [await registroPrevio(), [409, NO_ESTA_A_SU_CARGO]],
        [
          await cuentaDePrueba(),
          [409, 'Es una cuenta de prueba. Abra la práctica como sesión de prueba.'],
        ],
        [
          persona,
          [
            409,
            'No puede abrir su propia práctica como tutor. Elija a otro estudiante de la lista.',
          ],
        ],
        [randomUUID(), [404, SIN_ESTUDIANTE]],
        [await guardarPersona(['ESTUDIANTE'], SUPRIMIDA), [404, SIN_ESTUDIANTE]],
      ];

      for (const [estudianteId, respuesta] of esperadas)
        expect(problema(await abrir({ estudianteId }, token))).toEqual(respuesta);

      await vincular(estudiante, persona);
      expect((await abrir({}, token)).statusCode).toBe(201);
    });

    it('caso 252: un administrador que no es tutor no abre una práctica ordinaria', async () => {
      const r = await abrir({}, await entrar(administrador));

      expect(problema(r)).toEqual([
        403,
        'Solo el tutor del estudiante puede abrir una práctica ordinaria. Si quiere probar el sistema, elija ' +
          'una cuenta de prueba y abra una sesión de prueba.',
      ]);
      expect(await practicasDe()).toEqual([]);
    });

    it('caso 254: rige el modo de narración del perfil y, sin él, el que usa el tutor', async () => {
      const conModo = await guardarPersona(['ESTUDIANTE']);
      await db.preferenciaEstudiante.update({
        where: { usuarioId: conModo },
        data: { modoNarracion: 'LECTOR_PANTALLA' },
      });
      for (const id of [conModo, estudiante]) await vincular(id);

      const primera = (await abrir({ estudianteId: conModo })).json();
      const segunda = (await abrir()).json();

      expect(primera.preferencias.modoNarracion).toBe('LECTOR_PANTALLA');
      expect(segunda.preferencias.modoNarracion).toBe('VOZ_SITIO');
      expect((await guardada(primera.id)).modoNarracionSesion).toBe('LECTOR_PANTALLA');
      expect((await guardada(segunda.id)).modoNarracionSesion).toBe('VOZ_SITIO');
      const perfil = await db.preferenciaEstudiante.findUniqueOrThrow({
        where: { usuarioId: estudiante },
      });
      expect(perfil).toMatchObject({ modoNarracion: null, actualizadoEn: HACE_MUCHO });
    });

    /** El código de una práctica ya guardada de otra persona. */
    async function codigoOcupado(): Promise<string> {
      const otra = await guardarPersona(['ESTUDIANTE']);
      await vincular(otra);
      return (await abrir({ estudianteId: otra })).json().codigo;
    }

    it('caso 256: si el código ya existe, genera otro y repite la apertura', async () => {
      await vincular();
      const anterior = await abierta();
      const ocupado = await codigoOcupado();
      vi.mocked(codigos.generar).mockClear();
      vi.mocked(codigos.generar).mockReturnValueOnce(ocupado).mockReturnValueOnce(ocupado);

      const r = await abrir();

      expect(r.statusCode).toBe(201);
      expect(r.json().codigo).not.toBe(ocupado);
      expect(codigos.generar).toHaveBeenCalledTimes(3);
      expect((await practicasDe()).map(({ id }) => id)).toEqual([anterior, r.json().id]);
    });

    it('casos 256 y 291: tras 5 códigos repetidos, 500, y la que estaba abierta sigue', async () => {
      await vincular();
      const anterior = await guardada(await abierta());
      const ocupado = await codigoOcupado();
      vi.mocked(codigos.generar).mockClear();
      vi.mocked(codigos.generar).mockReturnValue(ocupado);

      expect((await abrir()).statusCode).toBe(500);

      expect(codigos.generar).toHaveBeenCalledTimes(5);
      expect(await practicasDe()).toEqual([anterior]);
    });

    it('caso 292: sin la metodología predeterminada, 500 y no se abre nada', async () => {
      await vincular();
      const contenidos = app.get(ContenidosService, { strict: false });
      vi.spyOn(contenidos, 'metodologiaPredeterminada').mockRejectedValue(new Error('falta'));

      expect((await abrir()).statusCode).toBe(500);
      expect(await practicasDe()).toEqual([]);
    });
  });

  describe('repetir la petición y recargar la página', () => {
    it('caso 259: con el mismo identificador, 200 y la misma sesión', async () => {
      await meter();
      const cuerpo = { id: randomUUID() };
      const primera = await abrir(cuerpo);

      // También si el estudiante ya salió de ese grupo: el grupo de la sesión no cambia.
      await vincular();
      await db.miembroGrupo.updateMany({
        where: { usuarioId: estudiante },
        data: { activo: false },
      });
      for (const repetida of [cuerpo, { id: cuerpo.id.toUpperCase(), grupoId: grupo }]) {
        const r = await abrir(repetida);
        expect(r.statusCode).toBe(200);
        expect({ ...r.json(), transcurridoMs: 0 }).toEqual({
          ...primera.json(),
          transcurridoMs: 0,
        });
      }
      expect(await practicasDe()).toHaveLength(1);
    });

    it('casos 260, 313 y 314: un identificador que ya se usó para otra cosa', async () => {
      const [otro, otroMas] = [
        await guardarPersona(['ESTUDIANTE']),
        await guardarPersona(['ESTUDIANTE']),
      ];
      const b = await guardarGrupo('Grupo B');
      await meter();
      await meter(b);
      for (const id of [otro, otroMas]) await vincular(id);
      await vincular(otro, otroTutor);
      await vincular(estudiante, otroTutor);
      const vigente = await abierta({ grupoId: grupo });
      const cerrada = await abierta({ estudianteId: otro });
      await cerrar(cerrada);
      const inactiva = await abierta({ estudianteId: otroMas });
      await envejecer(inactiva, 61);
      const antes = [await guardada(vigente), await guardada(cerrada), await guardada(inactiva)];

      const respuestas = [
        await abrir({ id: cerrada, estudianteId: otro }),
        await abrir({ id: vigente }, deOtroTutor),
        await abrir({ id: vigente, estudianteId: otro }),
        await abrir({ id: vigente, grupoId: b }),
        await abrir({ id: inactiva, estudianteId: otroMas }),
      ];

      for (const r of respuestas) expect(problema(r)).toEqual([409, NO_SE_ABRIO]);
      expect([await guardada(vigente), await guardada(cerrada), await guardada(inactiva)]).toEqual(
        antes,
      );
    });

    it('caso 314: si ya perdió al estudiante, 404', async () => {
      await vincular();
      const id = await abierta();
      await quitarVinculos();

      expect(problema(await abrir({ id }))).toEqual([404, SIN_ESTUDIANTE]);
    });

    it('caso 314: si perdió al estudiante y también es administrador, repetir da 404', async () => {
      const persona = await guardarPersona(['TUTOR', 'ADMINISTRADOR']);
      const token = await entrar(persona);
      await vincular(estudiante, persona);
      const id = await abierta({}, token);
      await db.vinculoTutorEstudiante.updateMany({
        where: { estudianteId: estudiante, tutorId: persona },
        data: { activo: false },
      });

      expect(problema(await abrir({ id }, token))).toEqual([404, SIN_ESTUDIANTE]);
    });

    it('caso 261: al recargar, es la misma sesión', async () => {
      await meter();
      const primera = (await abrir()).json();
      await db.sesionPractica.update({ where: { id: primera.id }, data: { desconexiones: 2 } });

      const r = await ver(primera.id.toUpperCase());

      expect(r.statusCode).toBe(200);
      expect(r.json()).toEqual({
        ...primera,
        desconexiones: 2,
        transcurridoMs: expect.any(Number),
        terminada: false,
      });
      expect(r.json().transcurridoMs).toBeGreaterThanOrEqual(primera.transcurridoMs);
    });

    it('casos 277 y 315: dice si ya terminó, y consultarla no la cambia', async () => {
      await vincular();
      const cerrada = await abierta();
      await cerrar(cerrada);
      const { fechaInicio, fechaFin } = await guardada(cerrada);
      const inactiva = await abierta();
      await envejecer(inactiva, 60);
      const antes = await guardada(inactiva);

      expect((await ver(cerrada)).json()).toMatchObject({
        terminada: true,
        transcurridoMs: fechaFin!.getTime() - fechaInicio.getTime(),
      });
      const r = await ver(inactiva);
      expect(r.statusCode).toBe(200);
      expect(r.json().terminada).toBe(true);
      expect(r.json().transcurridoMs).toBe(
        antes.ultimaActividadEn.getTime() - antes.fechaInicio.getTime(),
      );
      expect(await guardada(inactiva)).toEqual(antes);
    });

    it('casos 262, 271 y 285: la de otra persona responde como si no existiera', async () => {
      await vincular();
      await vincular(estudiante, otroTutor);
      const id = await abierta();
      const antes = await guardada(id);

      const deAdministrador = await entrar(administrador);

      for (const operacion of [...SIN_CERRAR, cerrar])
        for (const [cual, token] of [
          [id, deOtroTutor],
          [id, deAdministrador],
          [randomUUID(), deTutor],
        ] as const)
          expect(problema(await operacion(cual, token))).toEqual([404, SIN_PRACTICA]);
      expect(await guardada(id)).toEqual(antes);
    });
  });

  describe('ya hay una práctica abierta', () => {
    beforeEach(async () => {
      await vincular();
      await vincular(estudiante, otroTutor);
    });
    const AVISO =
      'La práctica de este estudiante ya está abierta en otro lugar. Si quiere continuar aquí, confírmelo y ' +
      'la otra se cerrará. Si no, vuelva a la lista de estudiantes.';

    it('casos 263 y 279: la suya se reemplaza sin preguntar, y termina al reemplazarla', async () => {
      const anterior = await abierta();
      await envejecer(anterior, 3);
      const antes = Date.now();

      const nueva = await abierta({}, await entrar(tutor));

      const [vieja, actual] = [await guardada(anterior), await guardada(nueva)];
      expect(vieja.finEstimado).toBe(true);
      esReciente(vieja.fechaFin, antes);
      expect(vieja.fechaFin!.getTime()).toBeLessThanOrEqual(actual.fechaInicio.getTime());
      expect(actual.fechaFin).toBeNull();
    });

    it('caso 279: tras 5 minutos y 30 segundos sin actividad, termina al reemplazarla', async () => {
      const anterior = await abierta();
      await envejecer(anterior, 5.5);
      const nueva = await abierta();

      expect((await guardada(anterior)).fechaFin).toEqual((await guardada(nueva)).fechaInicio);
    });

    it('caso 279: si llevaba más de 6 minutos sin actividad, termina en la última', async () => {
      const anterior = await abierta();
      const ultima = await envejecer(anterior, 7);

      await abierta();

      expect(await guardada(anterior)).toMatchObject({ fechaFin: ultima, finEstimado: true });
    });

    it('casos 264, 265 y 267: la activa de otra persona pide confirmar', async () => {
      const ajena = await abierta({}, deOtroTutor);
      await envejecer(ajena, 59);
      const antes = await guardada(ajena);

      const r = await abrir();
      expect(problema(r)).toEqual([409, AVISO, 'PRACTICA_ABIERTA']);
      expect(r.body).not.toContain(otroTutor);
      expect(problema(await abrir({ cerrarAbierta: false }))).toContain('PRACTICA_ABIERTA');
      expect(await practicasDe()).toEqual([antes]);

      const nueva = await abierta({ cerrarAbierta: true });
      expect(await guardada(ajena)).toMatchObject({
        fechaFin: antes.ultimaActividadEn,
        finEstimado: true,
      });
      // Quien la perdió se entera al avisar, y no abre otra.
      expect(problema(await avisar(ajena, deOtroTutor))).toEqual([409, TERMINADA]);
      expect(await practicasDe()).toHaveLength(2);
      expect((await guardada(nueva)).fechaFin).toBeNull();
    });

    it('caso 266: sin preguntar, si lleva una hora sin actividad', async () => {
      const ajena = await abierta({}, deOtroTutor);
      const ultima = await envejecer(ajena, 60);

      await abierta();

      expect(await guardada(ajena)).toMatchObject({ fechaFin: ultima, finEstimado: true });
    });

    it('casos 266 y 280: sin preguntar, si quien la abrió ya no tiene al estudiante', async () => {
      const ajena = await abierta({}, deOtroTutor);
      await db.vinculoTutorEstudiante.updateMany({
        where: { tutorId: otroTutor },
        data: { activo: false },
      });

      await abierta();

      expect((await guardada(ajena)).fechaFin).not.toBeNull();
    });

    it('caso 268: con varios estudiantes, abrir una no cierra las demás', async () => {
      const otro = await guardarPersona(['ESTUDIANTE']);
      await vincular(otro);

      const ids = [await abierta(), await abierta({ estudianteId: otro })];

      for (const id of ids) expect((await guardada(id)).fechaFin).toBeNull();
    });
  });

  describe('cerrar', () => {
    beforeEach(() => vincular());

    it('casos 269 y 270: queda la hora del servidor, y repetirlo no la cambia', async () => {
      const id = await abierta();
      const cuenta = () =>
        db.usuario.findUniqueOrThrow({
          where: { id: estudiante },
          include: { preferencia: true, vinculosComoEstudiante: true, membresias: true },
        });
      const cuentaAntes = await cuenta();
      const antes = Date.now();

      const r = await cerrar(id);

      expect(r.statusCode).toBe(204);
      expect(r.body).toBe('');
      const fila = await guardada(id);
      esReciente(fila.fechaFin, antes);
      expect(fila.finEstimado).toBe(false);
      expect((await cerrar(id)).statusCode).toBe(204);
      expect(await guardada(id)).toEqual(fila);
      expect(await cuenta()).toEqual(cuentaAntes);
    });

    it('casos 269 y 277: tras una hora sin actividad, el cierre no la alarga', async () => {
      const id = await abierta();
      const ultima = await envejecer(id, 60);

      expect((await cerrar(id)).statusCode).toBe(204);
      expect(await guardada(id)).toMatchObject({ fechaFin: ultima, finEstimado: true });
    });

    it('casos 270 y 283: quien la abrió la cierra aunque ya no tenga al estudiante', async () => {
      const id = await abierta();
      await quitarVinculos();
      expect((await cerrar(id)).statusCode).toBe(204);
      expect((await guardada(id)).fechaFin).not.toBeNull();

      const otro = await guardarPersona(['ESTUDIANTE']);
      await vincular(otro);
      const deSuprimido = await abierta({ estudianteId: otro });
      await suprimir(otro);
      expect((await cerrar(deSuprimido)).statusCode).toBe(204);
      expect((await guardada(deSuprimido)).finEstimado).toBe(false);
    });

    it('casos 272 y 273: la sesión nueva trae solo los datos del otro estudiante', async () => {
      const otro = await guardarPersona(['ESTUDIANTE'], { nombreOSeudonimo: 'Ana' });
      await vincular(otro);
      await db.preferenciaEstudiante.update({
        where: { usuarioId: estudiante },
        data: { modoNarracion: 'LECTOR_PANTALLA', tiempoCierreS: 20 },
      });
      const primera = await abierta();

      // Todavía sin cerrar la primera: el cierre se perdió en la red.
      const r = await abrir({ estudianteId: otro });

      expect(r.json()).toMatchObject({
        estudiante: { id: otro, nombre: 'Ana' },
        preferencias: { modoNarracion: 'VOZ_SITIO', tiempoCierreS: 3 },
      });
      expect((await cerrar(primera)).statusCode).toBe(204);
      expect((await guardada(r.json().id)).fechaFin).toBeNull();
    });

    it('caso 272: si la segunda no se puede abrir, la primera sigue cerrada', async () => {
      const ajeno = await guardarPersona(['ESTUDIANTE']);
      const primera = await abierta();
      expect((await cerrar(primera)).statusCode).toBe(204);
      const antes = await guardada(primera);
      expect(antes.fechaFin).not.toBeNull();

      expect((await abrir({ estudianteId: ajeno })).statusCode).toBe(404);

      expect(await practicasDe()).toEqual([antes]);
      expect(await practicasDe(ajeno)).toEqual([]);
    });
  });

  describe('actividad y pérdida del acceso', () => {
    beforeEach(() => vincular());

    /** Como si el tutor hubiera entrado y usado el sitio por última vez hace esos minutos. */
    async function envejecerAcceso(minutos: number): Promise<void> {
      const fecha = new Date(Date.now() - minutos * MINUTO);
      await db.sesionAcceso.updateMany({
        where: { usuarioId: tutor },
        data: { creadaEn: fecha, ultimaActividadEn: fecha },
      });
    }
    const accesoDelTutor = () => db.sesionAcceso.findFirstOrThrow({ where: { usuarioId: tutor } });

    it('caso 274: guarda la hora y extiende la sesión de acceso', async () => {
      const id = await abierta();
      await envejecer(id, 59);
      await envejecerAcceso(30);
      const antes = Date.now();

      const r = await avisar(id);

      expect(r.statusCode).toBe(204);
      expect(r.body).toBe('');
      const fila = await guardada(id);
      esReciente(fila.ultimaActividadEn, antes);
      expect(fila.fechaFin).toBeNull();
      esReciente((await accesoDelTutor()).ultimaActividadEn, antes);
    });

    it('caso 274: cerrar la práctica también extiende la sesión de acceso', async () => {
      const id = await abierta();
      await envejecerAcceso(30);
      const antes = Date.now();

      expect((await cerrar(id)).statusCode).toBe(204);

      esReciente((await accesoDelTutor()).ultimaActividadEn, antes);
    });

    it('caso 278: con actividad, no se corta aunque haya empezado el día anterior', async () => {
      const id = await abierta();
      await db.sesionPractica.update({
        where: { id },
        data: {
          fechaInicio: new Date(Date.now() - 25 * 60 * MINUTO),
          ultimaActividadEn: new Date(Date.now() - 5 * MINUTO),
        },
      });

      expect((await ver(id)).json().terminada).toBe(false);
      expect((await avisar(id)).statusCode).toBe(204);
      expect((await guardada(id)).fechaFin).toBeNull();
    });

    it('casos 275 y 278: una práctica que terminó no se reabre', async () => {
      const cerrada = await abierta();
      await cerrar(cerrada);
      const inactiva = await abierta();
      await envejecer(inactiva, 60);

      for (const id of [cerrada, inactiva]) {
        const antes = await guardada(id);
        expect(problema(await avisar(id))).toEqual([409, TERMINADA]);
        expect(await guardada(id)).toEqual(antes);
      }
      expect((await abrir()).statusCode).toBe(201);
    });

    it.each<[string, () => Promise<unknown>]>([
      [
        'termina el vínculo',
        () => pedir('DELETE', `/v1/estudiantes/${estudiante}/tutores/${tutor}`, deTutor),
      ],
      [
        'un administrador se lo retira',
        async () =>
          pedir(
            'DELETE',
            `/v1/estudiantes/${estudiante}/tutores/${tutor}`,
            await entrar(administrador),
          ),
      ],
      ['suprimen la cuenta', () => suprimir()],
    ])('casos 280 y 283: si %s, ya no puede seguir', async (_caso, perder) => {
      const id = await abierta();
      const antes = await guardada(id);
      const perfil = await preferencias();
      await perder();

      for (const operacion of SIN_CERRAR)
        expect(problema(await operacion(id))).toEqual([404, SIN_PRACTICA]);
      expect(await guardada(id)).toEqual(antes);
      expect(await preferencias()).toEqual(perfil);
    });

    it('caso 280: si solo lo tenía en un grupo y lo quita, no puede seguir, pero sí cerrarla', async () => {
      const sinVinculo = await guardarPersona(['ESTUDIANTE']);
      await meter(grupo, sinVinculo);
      const id = await abierta({ estudianteId: sinVinculo });
      const antes = await guardada(id);

      const r = await pedir('DELETE', `/v1/grupos/${grupo}/estudiantes/${sinVinculo}`, deTutor);

      expect(r.statusCode).toBe(204);
      for (const operacion of SIN_CERRAR)
        expect(problema(await operacion(id))).toEqual([404, SIN_PRACTICA]);
      expect(await guardada(id)).toEqual(antes);
      expect((await cerrar(id)).statusCode).toBe(204);
      expect((await guardada(id)).fechaFin).not.toBeNull();
    });

    it('casos 281 y 282: sale del grupo y sigue; lo pierde, lo recupera y sigue', async () => {
      await meter();
      const id = await abierta();
      const quitar = () =>
        pedir('DELETE', `/v1/grupos/${grupo}/estudiantes/${estudiante}`, deTutor);

      expect((await quitar()).statusCode).toBe(204);
      expect((await avisar(id)).statusCode).toBe(204);
      expect((await ver(id)).json().grupo).toEqual({ id: grupo, nombre: 'Grupo A' });

      await quitarVinculos();
      expect((await avisar(id)).statusCode).toBe(404);
      await db.vinculoTutorEstudiante.updateMany({
        where: { estudianteId: estudiante },
        data: { activo: true },
      });
      expect((await avisar(id)).statusCode).toBe(204);
    });

    it('caso 284: si vence la sesión de acceso, la práctica no se cierra', async () => {
      const id = await abierta();
      const antes = await guardada(id);
      const ayer = new Date(Date.now() - 24 * 60 * MINUTO);
      await db.sesionAcceso.updateMany({
        where: { usuarioId: tutor },
        data: { creadaEn: ayer, venceEn: new Date() },
      });

      expect((await avisar(id)).statusCode).toBe(401);
      expect(await guardada(id)).toEqual(antes);
      const otraVez = await entrar(tutor);
      expect((await avisar(id, otraVez)).statusCode).toBe(204);
      expect((await ver(id, otraVez)).json().codigo).toBe(antes.codigoSesion);
    });

    it('caso 284: si vence por inactividad, la práctica también terminó y se abre otra', async () => {
      const id = await abierta();
      const ultima = await envejecer(id, 60);
      await envejecerAcceso(60);
      const antes = await guardada(id);

      expect((await avisar(id)).statusCode).toBe(401);
      expect(await guardada(id)).toEqual(antes);

      const otraVez = await entrar(tutor);
      expect((await ver(id, otraVez)).json().terminada).toBe(true);
      expect(problema(await avisar(id, otraVez))).toEqual([409, TERMINADA]);
      const nueva = await abierta({}, otraVez);
      expect(await guardada(id)).toMatchObject({ fechaFin: ultima, finEstimado: true });
      expect((await guardada(nueva)).fechaFin).toBeNull();
    });
  });

  describe('sesiones de prueba', () => {
    let prueba: string;
    let deAdministrador: string;
    beforeEach(async () => {
      prueba = await cuentaDePrueba();
      deAdministrador = await entrar(administrador);
    });
    const dePrueba = (cambios: Cambios = {}) => ({
      finalidad: 'PRUEBA',
      estudianteId: prueba,
      ...cambios,
    });
    const abrirPrueba = (cambios: Cambios = {}, token = deAdministrador) =>
      abrir(dePrueba(cambios), token);
    /** Una persona con los dos roles y su sesión de acceso. */
    async function conDosRoles(): Promise<[string, string]> {
      const id = await guardarPersona(['TUTOR', 'ADMINISTRADOR']);
      return [id, await entrar(id)];
    }

    it('caso 294: un administrador abre la práctica de una cuenta de prueba', async () => {
      const r = await abrirPrueba();

      expect(r.statusCode).toBe(201);
      expect(r.json()).toMatchObject({
        finalidad: 'PRUEBA',
        estudiante: { id: prueba, nombre: NOMBRE },
        metodologia: { id: series },
        terminada: false,
      });
      expect(r.json()).not.toHaveProperty('grupo');
      expect(await practicasDe(prueba)).toMatchObject([
        {
          id: r.json().id,
          tipo: 'GUIADA',
          finalidad: 'PRUEBA',
          abiertaPorId: administrador,
          tutorAcompananteId: null,
          grupoId: null,
          metodologiaId: series,
        },
      ]);
    });

    it('casos 294 y 302 a 309: quien la abrió la usa hasta cerrarla', async () => {
      const id = await abierta(dePrueba(), deAdministrador);

      expect((await ver(id, deAdministrador)).statusCode).toBe(200);
      for (const operacion of [avisar, desconectar, ajustar, cerrar])
        expect((await operacion(id, deAdministrador)).statusCode).toBe(204);

      expect(await guardada(id)).toMatchObject({
        desconexiones: 1,
        tiempoCierreS: 9,
        finEstimado: false,
      });
      expect((await guardada(id)).fechaFin).not.toBeNull();
    });

    it('caso 295: guarda aparte qué tutor acompaña, y puede ser quien abre', async () => {
      const id = await abierta(dePrueba({ tutorAcompananteId: tutor }), deAdministrador);
      expect(await guardada(id)).toMatchObject({
        abiertaPorId: administrador,
        tutorAcompananteId: tutor,
      });

      const [persona, token] = await conDosRoles();
      const suya = dePrueba({ tutorAcompananteId: persona, estudianteId: await cuentaDePrueba() });
      expect(await guardada(await abierta(suya, token))).toMatchObject({
        abiertaPorId: persona,
        tutorAcompananteId: persona,
      });
    });

    it('caso 262: quien acompaña no puede usar la práctica', async () => {
      const id = await abierta(dePrueba({ tutorAcompananteId: tutor }), deAdministrador);
      const antes = await guardada(id);

      for (const operacion of [...SIN_CERRAR, cerrar])
        expect(problema(await operacion(id, deTutor))).toEqual([404, SIN_PRACTICA]);
      expect(await guardada(id)).toEqual(antes);
    });

    it('caso 283: si suprimen la cuenta de prueba, solo se puede cerrar', async () => {
      const id = await abierta(dePrueba(), deAdministrador);
      const antes = await guardada(id);
      const perfil = await preferencias(prueba);
      await suprimir(prueba);

      for (const operacion of SIN_CERRAR)
        expect(problema(await operacion(id, deAdministrador))).toEqual([404, SIN_PRACTICA]);
      expect(await guardada(id)).toEqual(antes);
      expect(await preferencias(prueba)).toEqual(perfil);
      expect((await cerrar(id, deAdministrador)).statusCode).toBe(204);
      expect((await guardada(id)).fechaFin).not.toBeNull();
    });

    it('caso 296: quien acompaña debe ser otro, tutor y con la cuenta activa', async () => {
      const id = await abierta(dePrueba(), deAdministrador);
      const antes = await guardada(id);
      const tambienTutor = await guardarPersona(['ESTUDIANTE', 'TUTOR'], { esCuentaPrueba: true });
      const pendiente = await guardarPersona(['TUTOR'], { estadoCuenta: 'PENDIENTE_APROBACION' });

      for (const cambios of [
        { tutorAcompananteId: randomUUID() },
        { tutorAcompananteId: administrador },
        { tutorAcompananteId: pendiente },
        { tutorAcompananteId: tambienTutor, estudianteId: tambienTutor },
      ])
        expect(problema(await abrirPrueba(cambios))).toEqual([
          409,
          'Esa persona no puede acompañar la práctica. Elija a un tutor de la lista.',
        ]);
      // La que ya estaba abierta sigue.
      expect(await practicasDe(prueba)).toEqual([antes]);
      expect(await practicasDe(tambienTutor)).toEqual([]);
    });

    it('caso 297: con un estudiante real no hay prueba', async () => {
      const suprimida = await guardarPersona(['ESTUDIANTE'], {
        ...SUPRIMIDA,
        esCuentaPrueba: true,
      });
      const previo = await registroPrevio();
      const SOLO_DE_PRUEBA =
        'Una sesión de prueba solo se abre con una cuenta de prueba. Elija una de la lista.';

      for (const estudianteId of [estudiante, previo])
        expect(problema(await abrirPrueba({ estudianteId }))).toEqual([409, SOLO_DE_PRUEBA]);
      for (const estudianteId of [randomUUID(), suprimida, tutor])
        expect(problema(await abrirPrueba({ estudianteId }))).toEqual([404, SIN_ESTUDIANTE]);
      for (const id of [estudiante, previo, suprimida]) expect(await practicasDe(id)).toEqual([]);
    });

    it('caso 300: con los dos roles, la finalidad decide cómo actúa', async () => {
      const [persona, token] = await conDosRoles();
      await vincular(estudiante, persona);

      const ordinaria = await abrir({ finalidad: 'ORDINARIA' }, token);
      expect(ordinaria.json()).toMatchObject({ finalidad: 'ORDINARIA' });
      expect((await abrirPrueba({}, token)).json()).toMatchObject({ finalidad: 'PRUEBA' });
      // Ni siquiera con un estudiante a su cargo.
      expect((await abrirPrueba({ estudianteId: estudiante }, token)).statusCode).toBe(409);
      expect((await guardada(ordinaria.json().id)).fechaFin).toBeNull();
    });

    it('casos 259 y 313: repetirla da la misma, y con otros datos no se abre', async () => {
      const id = randomUUID();
      const [persona, token] = await conDosRoles();
      const acompanante = await guardarPersona(['TUTOR']);
      const datosDePrueba = { id, tutorAcompananteId: acompanante };
      expect((await abrirPrueba(datosDePrueba, token)).statusCode).toBe(201);
      const antes = await guardada(id);

      // Quien acompañaba dejó de ser tutor: la práctica que ya se abrió es la misma.
      await quitarRol(acompanante, 'TUTOR');
      expect((await abrirPrueba(datosDePrueba, token)).statusCode).toBe(200);
      for (const otros of [
        dePrueba({ id, tutorAcompananteId: persona }),
        dePrueba({ id }),
        { id, estudianteId: prueba },
      ])
        expect(problema(await abrir(otros, token))).toEqual([409, NO_SE_ABRIO]);
      expect(await practicasDe(prueba)).toEqual([antes]);
    });

    it('caso 313: una ordinaria no se convierte en prueba', async () => {
      const [persona, token] = await conDosRoles();
      await vincular(estudiante, persona);
      const id = await abierta({}, token);

      const r = await abrirPrueba({ id, estudianteId: estudiante }, token);

      expect(problema(r)).toEqual([409, NO_SE_ABRIO]);
      expect(await guardada(id)).toMatchObject({ finalidad: 'ORDINARIA', fechaFin: null });
    });

    it('casos 264, 265 y 267: la de otro administrador pide confirmar', async () => {
      const deOtro = await entrar(await guardarPersona(['ADMINISTRADOR']));
      const id = await abierta(dePrueba(), deAdministrador);

      const r = await abrirPrueba({}, deOtro);
      expect([r.statusCode, r.json().motivo]).toEqual([409, 'PRACTICA_ABIERTA']);
      expect((await guardada(id)).fechaFin).toBeNull();

      expect((await abrirPrueba({ cerrarAbierta: true }, deOtro)).statusCode).toBe(201);
      expect((await guardada(id)).finEstimado).toBe(true);
      expect(problema(await avisar(id, deAdministrador))).toEqual([409, TERMINADA]);
    });

    it.each<[string, NombreRol]>([
      ['caso 316: quien abrió una prueba y ya no es administrador', 'ADMINISTRADOR'],
      ['caso 280: quien abrió una ordinaria y ya no es tutor', 'TUTOR'],
    ])('%s no puede seguir, solo cerrarla', async (_caso, rol) => {
      const [persona, token] = await conDosRoles();
      await vincular(estudiante, persona);
      const esPrueba = rol === 'ADMINISTRADOR';
      const cambios = esPrueba ? dePrueba() : {};
      const id = await abierta(cambios, token);
      const antes = await guardada(id);
      const perfil = await preferencias(antes.estudianteId);

      await quitarRol(persona, rol);

      for (const operacion of SIN_CERRAR)
        expect(problema(await operacion(id, token))).toEqual([404, SIN_PRACTICA]);
      expect((await abrir({ ...cambios, id }, token)).statusCode).toBe(403);
      expect(await guardada(id)).toEqual(antes);
      expect(await preferencias(antes.estudianteId)).toEqual(perfil);
      expect((await cerrar(id, token)).statusCode).toBe(204);
      expect((await guardada(id)).fechaFin).not.toBeNull();
    });

    it.each<[string, NombreRol]>([
      ['caso 316: una prueba de quien ya no es administrador', 'ADMINISTRADOR'],
      ['caso 266: una ordinaria de quien ya no es tutor', 'TUTOR'],
    ])('%s se reemplaza sin preguntar', async (_caso, rol) => {
      const [persona, token] = await conDosRoles();
      await vincular(estudiante, persona);
      await vincular();
      const esPrueba = rol === 'ADMINISTRADOR';
      const id = await abierta(esPrueba ? dePrueba() : {}, token);

      await quitarRol(persona, rol);

      const r = await (esPrueba ? abrirPrueba() : abrir());
      expect(r.statusCode).toBe(201);
      expect((await guardada(id)).finEstimado).toBe(true);
    });
  });

  describe('desconexiones', () => {
    beforeEach(() => vincular());

    it('casos 302, 303 y 305: queda el mayor de los totales y la práctica sigue', async () => {
      const id = await abierta();
      const { desconexiones: _, ...antes } = await guardada(id);

      for (const [total, queda] of [
        [0, 0],
        [2, 2],
        [2, 2],
        [1, 2],
        [32_767, 32_767],
      ] as const) {
        const r = await desconectar(id, deTutor, total);
        expect([r.statusCode, r.body]).toEqual([204, '']);
        expect(await guardada(id)).toEqual({ ...antes, desconexiones: queda });
      }
      expect((await ver(id)).json()).toMatchObject({ desconexiones: 32_767, terminada: false });
    });

    it('caso 304: con la práctica terminada se guarda, y no cambia el fin', async () => {
      const cerrada = await abierta();
      await desconectar(cerrada, deTutor, 2);
      await cerrar(cerrada);
      const inactiva = await abierta();
      await desconectar(inactiva, deTutor, 2);
      await envejecer(inactiva, 60);

      for (const id of [cerrada, inactiva]) {
        const antes = await guardada(id);
        for (const [total, queda] of [
          [1, 2],
          [3, 3],
        ] as const) {
          expect((await desconectar(id, deTutor, total)).statusCode).toBe(204);
          expect(await guardada(id)).toEqual({ ...antes, desconexiones: queda });
        }
      }
    });

    it('caso 306: no extiende la sesión de acceso del tutor', async () => {
      const id = await abierta();
      const hace30 = new Date(Date.now() - 30 * MINUTO);
      await db.sesionAcceso.updateMany({
        where: { usuarioId: tutor },
        data: { creadaEn: hace30, ultimaActividadEn: hace30 },
      });

      expect((await desconectar(id)).statusCode).toBe(204);

      const acceso = await db.sesionAcceso.findFirstOrThrow({ where: { usuarioId: tutor } });
      expect(acceso.ultimaActividadEn).toEqual(hace30);
    });
  });

  describe('ajustes durante la práctica', () => {
    beforeEach(() => vincular());

    it('caso 307: el tiempo de cierre queda en la sesión y en el perfil', async () => {
      const id = await abierta();
      const [sesion, perfil] = [await guardada(id), await preferencias()];
      const antes = Date.now();

      for (const tiempoCierreS of [1, 30]) {
        const r = await ajustar(id, deTutor, { tiempoCierreS });

        expect([r.statusCode, r.body]).toEqual([204, '']);
        expect(await guardada(id)).toEqual({ ...sesion, tiempoCierreS });
        const { actualizadoEn, ...resto } = await preferencias();
        esReciente(actualizadoEn, antes);
        expect({ ...resto, actualizadoEn: perfil.actualizadoEn }).toEqual({
          ...perfil,
          tiempoCierreS,
        });
        expect((await ver(id)).json().preferencias.tiempoCierreS).toBe(tiempoCierreS);
      }
    });

    it('caso 307: si falla el perfil, tampoco cambia la sesión', async () => {
      const id = await abierta();
      const antes = await guardada(id);
      vi.spyOn(identidad, 'cambiarTiempoDeCierre').mockRejectedValue(new Error('Falla ficticia'));

      expect((await ajustar(id)).statusCode).toBe(500);
      expect(await guardada(id)).toEqual(antes);
    });

    it('caso 309: el modo de narración cambia solo en esa sesión', async () => {
      const id = await abierta();
      const [sesion, perfil] = [await guardada(id), await preferencias()];

      const r = await ajustar(id, deTutor, { modoNarracion: 'LECTOR_PANTALLA' });

      expect(r.statusCode).toBe(204);
      expect(await guardada(id)).toEqual({ ...sesion, modoNarracionSesion: 'LECTOR_PANTALLA' });
      expect(await preferencias()).toEqual(perfil);
      expect((await ver(id)).json().preferencias.modoNarracion).toBe('LECTOR_PANTALLA');
    });

    it('casos 307 y 309: los dos en una petición', async () => {
      const id = await abierta();

      await ajustar(id, deTutor, { tiempoCierreS: 7, modoNarracion: 'LECTOR_PANTALLA' });

      expect(await guardada(id)).toMatchObject({
        tiempoCierreS: 7,
        modoNarracionSesion: 'LECTOR_PANTALLA',
      });
      expect(await preferencias()).toMatchObject({ tiempoCierreS: 7, modoNarracion: null });
    });

    it('caso 311: una práctica que terminó no se ajusta', async () => {
      const cerrada = await abierta();
      await cerrar(cerrada);
      const inactiva = await abierta();
      await envejecer(inactiva, 60);
      const perfil = await preferencias();

      for (const id of [cerrada, inactiva]) {
        const antes = await guardada(id);
        expect(problema(await ajustar(id))).toEqual([409, TERMINADA]);
        expect(await guardada(id)).toEqual(antes);
      }
      expect(await preferencias()).toEqual(perfil);
    });
  });

  describe('carreras', () => {
    beforeEach(async () => {
      await vincular();
      await vincular(estudiante, otroTutor);
    });
    const practicasEn = (tx: Tx) => {
      const base = baseEn(tx);
      const contenidos = new ContenidosService(base);
      return new SesionesPracticaService(
        base,
        identidad,
        contenidos,
        new GruposService(base, identidad),
        codigos,
      );
    };
    const abrirEn =
      (cambios: Cambios = {}, tutorId = tutor) =>
      (tx: Tx) =>
        practicasEn(tx).abrir(datos(cambios), sesionDe(tutorId, 'TUTOR'));
    const cerrarEn = (id: string) => (tx: Tx) => practicasEn(tx).cerrar(id, tutor);
    const avisarEn = (id: string) => (tx: Tx) => practicasEn(tx).registrarActividad(id, tutor);
    const desconectarEn = (id: string, total: number) => (tx: Tx) =>
      practicasEn(tx).registrarDesconexiones(id, tutor, total);
    const ajustarEn = (id: string, tiempoCierreS: number) => (tx: Tx) =>
      practicasEn(tx).ajustar(id, tutor, { tiempoCierreS });
    const retirarEn = (tx: Tx) =>
      new GruposService(baseEn(tx), identidad).terminarVinculo(
        estudiante,
        tutor,
        sesionDe(administrador, 'ADMINISTRADOR'),
      );

    it('caso 286: dos tutores a la vez, queda una abierta', async () => {
      await expect(enCarrera(db, abrirEn({}, otroTutor), abrirEn())).rejects.toMatchObject({
        status: 409,
        motivo: 'PRACTICA_ABIERTA',
      });
      expect(await practicasDe()).toMatchObject([{ abiertaPorId: otroTutor, fechaFin: null }]);
    });

    it('caso 287: la misma apertura dos veces a la vez, una sola sesión', async () => {
      const id = randomUUID();

      const segunda = await enCarrera(db, abrirEn({ id }), abrirEn({ id }));

      expect(segunda).toMatchObject({ esNueva: false, practica: { id } });
      expect(await practicasDe()).toHaveLength(1);
    });

    it('casos 260 y 287: el mismo identificador a la vez, de otra persona y otro estudiante', async () => {
      const otro = await guardarPersona(['ESTUDIANTE']);
      await vincular(otro, otroTutor);
      const id = randomUUID();

      const segunda = enCarrera(
        db,
        abrirEn({ id }),
        abrirEn({ id, estudianteId: otro }, otroTutor),
      );

      await expect(segunda).rejects.toMatchObject({ status: 409, message: NO_SE_ABRIO });
      expect(await practicasDe(otro)).toEqual([]);
    });

    it('caso 288: si pierde al estudiante primero, no se abre', async () => {
      await expect(enCarrera(db, retirarEn, abrirEn())).rejects.toMatchObject({ status: 404 });
      expect(await practicasDe()).toEqual([]);
    });

    it('caso 288: si abre primero, se abre y después no puede seguir', async () => {
      const id = randomUUID();

      await enCarrera(db, abrirEn({ id }), retirarEn);

      expect((await guardada(id)).fechaFin).toBeNull();
      expect((await avisar(id)).statusCode).toBe(404);
    });

    it('caso 288: si sale primero del grupo elegido, 409', async () => {
      await meter();
      const quitarEn = (tx: Tx) => {
        const base = baseEn(tx);
        const estudiantes = new GruposService(base, identidad);
        return new GruposDeTutorService(
          base,
          new ContenidosService(base),
          identidad,
          estudiantes,
        ).quitar(grupo, estudiante, tutor);
      };

      const apertura = enCarrera(db, quitarEn, abrirEn({ grupoId: grupo }));

      await expect(apertura).rejects.toMatchObject({ status: 409 });
      expect(await practicasDe()).toEqual([]);
    });

    it('caso 289: una actividad que esperó al cierre no la reabre', async () => {
      const id = await abierta();

      await expect(enCarrera(db, cerrarEn(id), avisarEn(id))).rejects.toMatchObject({
        status: 409,
      });
      expect((await guardada(id)).fechaFin).not.toBeNull();
    });

    it('caso 289: un cierre que esperó al reemplazo no cambia el fin', async () => {
      const id = await abierta();

      await enCarrera(db, abrirEn({ cerrarAbierta: true }, otroTutor), cerrarEn(id));

      const [vieja, nueva] = await practicasDe();
      expect(vieja).toMatchObject({ id, finEstimado: true });
      expect(vieja!.fechaFin!.getTime()).toBeLessThanOrEqual(nueva!.fechaInicio.getTime());
      expect(nueva).toMatchObject({ abiertaPorId: otroTutor, fechaFin: null });
    });

    it('caso 289: la última actividad no retrocede', async () => {
      const id = await abierta();
      const despues = new Date(Date.now() + MINUTO);
      await db.sesionPractica.update({ where: { id }, data: { ultimaActividadEn: despues } });

      expect((await avisar(id)).statusCode).toBe(204);
      expect((await guardada(id)).ultimaActividadEn).toEqual(despues);
    });

    it('casos 289 y 290: con dos actividades a la vez, la hora no retrocede', async () => {
      const id = await abierta();
      const despues = new Date(Date.now() + MINUTO);

      // Mientras la segunda espera, queda guardada una hora posterior a la suya.
      await enCarrera(db, avisarEn(id), avisarEn(id), (tx) =>
        tx.sesionPractica.update({ where: { id }, data: { ultimaActividadEn: despues } }),
      );
      expect((await guardada(id)).ultimaActividadEn).toEqual(despues);

      await envejecer(id, 30);
      const antes = Date.now();
      const respuestas = await Promise.all([avisar(id), avisar(id), avisar(id)]);
      expect(respuestas.map((r) => r.statusCode)).toEqual([204, 204, 204]);
      const { ultimaActividadEn, fechaFin } = await guardada(id);
      esReciente(ultimaActividadEn, antes);
      expect(fechaFin).toBeNull();
    });

    it('caso 316: si pierde el rol a la vez que ajusta, no cambia nada', async () => {
      const persona = await guardarPersona(['TUTOR', 'ADMINISTRADOR']);
      const prueba = await cuentaDePrueba();
      const id = await abierta(
        { finalidad: 'PRUEBA', estudianteId: prueba },
        await entrar(persona),
      );
      const perfil = await preferencias(prueba);
      const quitarRolEn = async (tx: Tx) => {
        await identidad.bloquear(tx, [persona]);
        await tx.usuarioRol.deleteMany({
          where: { usuarioId: persona, rol: { nombre: 'administrador' } },
        });
      };

      const ajuste = enCarrera(db, quitarRolEn, (tx) =>
        practicasEn(tx).ajustar(id, persona, { tiempoCierreS: 9 }),
      );

      await expect(ajuste).rejects.toMatchObject({ status: 404 });
      expect((await guardada(id)).tiempoCierreS).toBeNull();
      expect(await preferencias(prueba)).toEqual(perfil);
    });

    it('caso 303: con dos totales a la vez, queda el mayor', async () => {
      const id = await abierta();

      await enCarrera(db, desconectarEn(id, 5), desconectarEn(id, 3));
      expect((await guardada(id)).desconexiones).toBe(5);
      await enCarrera(db, desconectarEn(id, 6), desconectarEn(id, 8));
      expect((await guardada(id)).desconexiones).toBe(8);
    });

    it('caso 312: con dos ajustes a la vez, vale el último en los dos lugares', async () => {
      const id = await abierta();

      await enCarrera(db, ajustarEn(id, 5), ajustarEn(id, 9));

      expect((await guardada(id)).tiempoCierreS).toBe(9);
      expect((await preferencias()).tiempoCierreS).toBe(9);
    });

    it('caso 312: un ajuste que esperó al cierre no cambia nada', async () => {
      const id = await abierta();
      const perfil = await preferencias();

      await expect(enCarrera(db, cerrarEn(id), ajustarEn(id, 9))).rejects.toMatchObject({
        status: 409,
      });
      expect((await guardada(id)).tiempoCierreS).toBeNull();
      expect(await preferencias()).toEqual(perfil);
    });

    it('caso 312: un cierre que esperó al ajuste lo conserva', async () => {
      const id = await abierta();

      await enCarrera(db, ajustarEn(id, 9), cerrarEn(id));

      const { tiempoCierreS, fechaFin } = await guardada(id);
      expect(tiempoCierreS).toBe(9);
      expect(fechaFin).not.toBeNull();
      expect((await preferencias()).tiempoCierreS).toBe(9);
    });

    it('casos 290 y 312: por la API, ajustes y desconexiones a la vez que el cierre', async () => {
      const id = await abierta();

      const SIEMPRE = [204];
      const SI_SIGUE_ABIERTA = [204, 409];
      const peticiones = [
        [SI_SIGUE_ABIERTA, ajustar(id, deTutor, { tiempoCierreS: 4 })],
        [SIEMPRE, desconectar(id, deTutor, 2)],
        [SI_SIGUE_ABIERTA, ajustar(id, deTutor, { tiempoCierreS: 8 })],
        [SI_SIGUE_ABIERTA, avisar(id)],
        [SIEMPRE, cerrar(id)],
        [SIEMPRE, desconectar(id, deTutor, 1)],
        [SI_SIGUE_ABIERTA, ajustar(id, deTutor, { tiempoCierreS: 12 })],
      ] as const;
      const respuestas = await Promise.all(peticiones.map(([, peticion]) => peticion));

      for (const [i, [admitidas]] of peticiones.entries())
        expect(admitidas).toContain(respuestas[i]!.statusCode);
      const { tiempoCierreS, desconexiones, fechaFin } = await guardada(id);
      expect(fechaFin).not.toBeNull();
      expect(desconexiones).toBe(2);
      // Si el cierre llegó antes que los tres ajustes, el perfil conserva el inicial.
      expect((await preferencias()).tiempoCierreS).toBe(tiempoCierreS ?? 3);
    });

    it('caso 290: por la API, todo a la vez y sin interbloqueos', async () => {
      const id = await abierta();
      const deAdministrador = await entrar(administrador);

      const respuestas = await Promise.all([
        abrir({}, deOtroTutor),
        abrir({ cerrarAbierta: true }, deOtroTutor),
        abrir(),
        avisar(id),
        avisar(id),
        cerrar(id),
        ver(id),
        pedir('DELETE', `/v1/estudiantes/${estudiante}/tutores/${tutor}`, deAdministrador),
        pedir('POST', `/v1/grupos/${grupo}/estudiantes`, deTutor, { estudianteId: estudiante }),
        abrir({ cerrarAbierta: true }),
      ]);

      for (const r of respuestas) expect([200, 201, 204, 404, 409]).toContain(r.statusCode);
      const abiertas = (await practicasDe()).filter(({ fechaFin }) => !fechaFin);
      expect(abiertas.length).toBeLessThanOrEqual(1);
    });
  });
});
