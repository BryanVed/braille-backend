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
import { CodigosService } from '../../src/identidad/codigos.service.js';
import { IdentidadService } from '../../src/identidad/identidad.service.js';
import { SesionesService } from '../../src/identidad/sesiones.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { crearApp } from '../soporte/crear-app.js';
import { baseEn, enCarrera } from './soporte/carrera.js';

// Los estudiantes de un grupo, y quién es «estudiante propio», sobre `braille_pruebas_api`. Guarda filas: cada
// prueba crea sus personas. Los datos inválidos se prueban en `test/grupos.e2e-spec.ts`.
const GRUPOS = '/v1/grupos';
const ESTUDIANTES = '/v1/estudiantes';
const NOMBRE = 'Persona Ficticia';
const SIN_ESTUDIANTE = 'No encontramos a ese estudiante. Vuelva a la lista y elíjalo otra vez.';
const SIN_GRUPO = 'No encontramos ese grupo. Vuelva a la lista de grupos y elíjalo otra vez.';
const HACE_MUCHO = new Date(0);
type Tx = Prisma.TransactionClient;

describe('Estudiantes de un grupo con PostgreSQL (RF-31, RF-29, RN-02, RN-21)', () => {
  let app: NestFastifyApplication;
  let db: PrismaService;
  let identidad: IdentidadService;
  let codigos: CodigosService;
  let metodologiaId: string;
  const registro: string[] = [];
  /** Datos que ninguna prueba puede dejar en el registro. */
  const secretos = new Set<string>();
  let administrador: string;
  let tutor: string;
  let otroTutor: string;
  let estudiante: string;
  let grupo: string;
  let deAdministrador: string;
  let deTutor: string;
  let deOtroTutor: string;

  beforeAll(async () => {
    db = new PrismaService({ urlBaseDeDatos: inject('urlBaseDePruebasApi') } as Configuracion);
    app = await crearApp({ base: db, registro });
    identidad = app.get(IdentidadService, { strict: false });
    codigos = app.get(CodigosService, { strict: false });
    ({ id: metodologiaId } = await db.metodologia.findFirstOrThrow());
  });
  afterAll(() => app?.close());
  beforeEach(async () => {
    registro.length = 0;
    secretos.clear();
    secretos.add(NOMBRE);
    vi.spyOn(codigos, 'generar');
    administrador = await guardarPersona(['ADMINISTRADOR']);
    tutor = await guardarPersona(['TUTOR'], { nombreOSeudonimo: 'Tutora Uno' });
    otroTutor = await guardarPersona(['TUTOR'], { nombreOSeudonimo: 'Tutor Dos' });
    estudiante = await guardarPersona(['ESTUDIANTE']);
    grupo = await guardarGrupo('Grupo A');
    deAdministrador = await abrirSesion(administrador);
    deTutor = await abrirSesion(tutor);
    deOtroTutor = await abrirSesion(otroTutor);
  });
  afterEach(() => {
    for (const { value } of vi.mocked(codigos.generar).mock.results) secretos.add(String(value));
    vi.restoreAllMocks();
    // Caso 205.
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
        nombreOSeudonimo: cambios.estadoCuenta === SUPRIMIDA ? 'Cuenta suprimida' : NOMBRE,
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
  const SUPRIMIDA = 'ELIMINADA_O_ANONIMIZADA';
  const registroPrevio = () =>
    guardarPersona(['ESTUDIANTE'], { esMenorEdad: true, estadoCuenta: 'PREREGISTRO_MENOR' });
  const suprimido = () => guardarPersona(['ESTUDIANTE'], { estadoCuenta: SUPRIMIDA });
  const cuentaDePrueba = () => guardarPersona(['ESTUDIANTE'], { esCuentaPrueba: true });

  async function guardarGrupo(nombre: string, tutorId = tutor): Promise<string> {
    const { id } = await db.grupo.create({
      data: { nombre, tutorId, metodologiaId, fechaCreacion: new Date() },
    });
    return id;
  }
  const vincular = (estudianteId = estudiante, tutorId = tutor, activo = true) =>
    db.vinculoTutorEstudiante.create({
      data: { tutorId, estudianteId, fechaAsignacion: HACE_MUCHO, activo },
    });
  const meter = (grupoId = grupo, usuarioId = estudiante, activo = true) =>
    db.miembroGrupo.create({ data: { grupoId, usuarioId, fechaIngreso: HACE_MUCHO, activo } });
  const ponerPrincipal = (grupoPrincipalId: string, usuarioId = estudiante) =>
    db.preferenciaEstudiante.update({ where: { usuarioId }, data: { grupoPrincipalId } });

  const membresias = (usuarioId = estudiante) =>
    db.miembroGrupo.findMany({ where: { usuarioId }, orderBy: { grupoId: 'asc' } });
  /** Los grupos en los que sigue, en orden. */
  const gruposDe = async (usuarioId = estudiante) =>
    (await membresias(usuarioId)).filter((m) => m.activo).map((m) => m.grupoId);
  /** Quiénes tienen un vínculo activo, en orden. */
  const tutoresDe = async (estudianteId = estudiante) =>
    (
      await db.vinculoTutorEstudiante.findMany({
        where: { estudianteId, activo: true },
        orderBy: { tutorId: 'asc' },
      })
    ).map(({ tutorId }) => tutorId);
  const preferenciaDe = (usuarioId = estudiante) =>
    db.preferenciaEstudiante.findUniqueOrThrow({ where: { usuarioId } });
  /** Todo lo que una operación rechazada no puede cambiar. */
  const foto = async (id: string) => [
    await db.usuario.findUnique({
      where: { id },
      include: { preferencia: true, autorizaciones: true, vinculosComoEstudiante: true },
    }),
    await membresias(id),
  ];

  /** Una sesión abierta con código, una práctica con un intento y el progreso en un módulo. */
  async function guardarHistorial(usuarioId: string): Promise<void> {
    const fecha = new Date();
    const { moduloId, simboloId, simbolo } = await db.moduloSimbolo.findFirstOrThrow({
      where: { simbolo: { caracter: 'd' } },
      include: { simbolo: true },
    });
    await db.sesionAcceso.create({
      data: {
        tokenHash: randomUUID(),
        usuarioId,
        medio: 'CODIGO',
        creadaEn: fecha,
        ultimaActividadEn: fecha,
        venceEn: new Date(fecha.getTime() + 3_600_000),
      },
    });
    const { id: sesionId } = await db.sesionPractica.create({
      data: {
        codigoSesion: randomUUID().slice(0, 12),
        estudianteId: usuarioId,
        tipo: 'GUIADA',
        abiertaPorId: tutor,
        metodologiaId,
        grupoId: grupo,
        modoNarracionSesion: 'VOZ_SITIO',
        fechaInicio: fecha,
        ultimaActividadEn: fecha,
        fechaFin: fecha,
      },
    });
    await db.intento.create({
      data: {
        id: randomUUID(),
        estudianteId: usuarioId,
        sesionId,
        moduloId,
        tipoActividad: 'ESCRITURA_SIGNO',
        simboloEsperadoId: simboloId,
        mascaraEsperada: simbolo.mascara,
        mascaraRespuesta: simbolo.mascara,
        resultado: 'ACIERTO',
        origenEntrada: 'BOTONES',
        orientacionEfectiva: 'PIZARRA',
        modoEscritura: 'FORMACION',
        tiempoCierreS: 3,
        tiempoDesdeInicioMs: 0,
        duracionRespuestaMs: 0,
        realizadoEn: fecha,
      },
    });
    await db.progresoModulo.create({
      data: { usuarioId, moduloId, fase: 'LECTURA', estado: 'EN_CURSO', fechaInicio: fecha },
    });
    await db.progresoSignoModulo.create({
      data: { usuarioId, moduloId, simboloId, actualizadoEn: fecha },
    });
  }
  const historialDe = (id: string) =>
    db.usuario.findUniqueOrThrow({
      where: { id },
      select: {
        codigoAccesoHash: true,
        sesionesAcceso: true,
        sesiones: true,
        intentos: true,
        progresoModulos: true,
        progresoSignos: true,
      },
    });

  /** Los servicios de los grupos sobre otra base. */
  const gruposCon = (base: PrismaService) =>
    new GruposDeTutorService(
      base,
      new ContenidosService(base),
      identidad,
      new GruposService(base, identidad),
    );

  async function abrirSesion(usuarioId: string): Promise<string> {
    const sesiones = app.get(SesionesService, { strict: false });
    const token = (await sesiones.abrir(db, { usuarioId, medio: 'CONTRASENA' }))!;
    secretos.add(token);
    return token;
  }
  /** Lo que recibe un servicio de quien hace la petición. */
  const sesionDe = (id: string, ...roles: NombreRol[]) =>
    ({ usuario: { id, nombre: NOMBRE }, roles }) as SesionVigente;

  const pedir = (method: 'GET' | 'POST' | 'DELETE', url: string, token: string, payload?: object) =>
    app.inject({ method, url, payload, headers: { cookie: `__Host-sesion_acceso=${token}` } });
  const agregar = (estudianteId = estudiante, grupoId = grupo, token = deTutor) =>
    pedir('POST', `${GRUPOS}/${grupoId}/estudiantes`, token, { estudianteId });
  const quitar = (estudianteId = estudiante, grupoId = grupo, token = deTutor) =>
    pedir('DELETE', `${GRUPOS}/${grupoId}/estudiantes/${estudianteId}`, token);
  const ver = (grupoId = grupo, token = deTutor) => pedir('GET', `${GRUPOS}/${grupoId}`, token);
  const terminar = (token = deAdministrador, tutorId = tutor, estudianteId = estudiante) =>
    pedir('DELETE', `${ESTUDIANTES}/${estudianteId}/tutores/${tutorId}`, token);
  const pedirCodigo = (estudianteId = estudiante, token = deTutor) =>
    pedir('POST', `${ESTUDIANTES}/${estudianteId}/codigo`, token);
  const activar = (estudianteId = estudiante, token = deTutor) =>
    pedir('POST', `${ESTUDIANTES}/${estudianteId}/activacion`, token, { nombre: NOMBRE, edad: 13 });
  type Visto = { id: string; [dato: string]: unknown };
  async function lista(token = deTutor): Promise<Visto[]> {
    const r = await pedir('GET', ESTUDIANTES, token);
    expect(r.statusCode).toBe(200);
    return r.json();
  }
  const idsDeLaLista = async (token = deTutor) => (await lista(token)).map(({ id }) => id);

  const noEncontrado = (detail: string, instance: string) => ({
    type: 'about:blank',
    title: 'Recurso no encontrado',
    status: 404,
    detail,
    instance,
  });
  const esReciente = (fecha: Date, antes: number) => {
    expect(fecha.getTime()).toBeGreaterThanOrEqual(antes);
    expect(fecha.getTime()).toBeLessThanOrEqual(Date.now());
  };

  describe('agregar a un estudiante', () => {
    it.each([
      ['un adulto', false],
      ['un menor ya activado', true],
    ])('caso 206: agrega a %s, y el vínculo no cambia', async (_caso, esMenorEdad) => {
      const id = await guardarPersona(['ESTUDIANTE'], { esMenorEdad });
      await vincular(id);
      const [cuenta] = await foto(id);
      const antes = Date.now();

      const r = await agregar(id);

      expect(r.statusCode).toBe(204);
      expect(r.body).toBe('');
      const [miembro, ...otros] = await membresias(id);
      expect(otros).toEqual([]);
      expect(miembro).toMatchObject({ grupoId: grupo, activo: true });
      esReciente(miembro!.fechaIngreso, antes);
      expect((await foto(id))[0]).toEqual(cuenta);
    });

    it('caso 206: los identificadores pueden llegar en mayúsculas', async () => {
      await vincular();

      expect((await agregar(estudiante.toUpperCase(), grupo.toUpperCase())).statusCode).toBe(204);
      expect(await gruposDe()).toEqual([grupo]);
      expect((await quitar(estudiante.toUpperCase(), grupo.toUpperCase())).statusCode).toBe(204);
      expect(await gruposDe()).toEqual([]);
    });

    it('caso 207: si ya está, no cambia nada', async () => {
      await vincular();
      await meter();
      const antes = await foto(estudiante);

      expect((await agregar()).statusCode).toBe(204);
      expect(await foto(estudiante)).toEqual(antes);
    });

    it('caso 208: si lo habían quitado, reactiva la misma fila y no toca el grupo principal', async () => {
      const otroGrupo = await guardarGrupo('Grupo B');
      await vincular();
      await meter(grupo, estudiante, false);
      await meter(otroGrupo);
      const antes = Date.now();

      expect((await agregar()).statusCode).toBe(204);

      expect((await preferenciaDe()).grupoPrincipalId).toBeNull();
      const filas = await membresias();
      expect(filas).toHaveLength(2);
      const fila = filas.find((m) => m.grupoId === grupo)!;
      expect(fila.activo).toBe(true);
      esReciente(fila.fechaIngreso, antes);

      // Con otro grupo principal, volver a agregarlo lo conserva.
      await quitar();
      await ponerPrincipal(otroGrupo);
      expect((await agregar()).statusCode).toBe(204);
      expect((await preferenciaDe()).grupoPrincipalId).toBe(otroGrupo);
    });

    it('caso 209: puede estar en varios grupos, del mismo tutor o de otro', async () => {
      const [b, ajeno] = [await guardarGrupo('Grupo B'), await guardarGrupo('Grupo A', otroTutor)];
      await vincular();
      await vincular(estudiante, otroTutor);

      const respuestas = [
        await agregar(),
        await agregar(estudiante, b),
        await agregar(estudiante, ajeno, deOtroTutor),
      ];

      expect(respuestas.map((r) => r.statusCode)).toEqual([204, 204, 204]);
      expect(await gruposDe()).toEqual([grupo, b, ajeno].sort());
      await quitar(estudiante, b);
      expect(await gruposDe()).toEqual([grupo, ajeno].sort());
    });

    it('caso 210: también a quien es suyo solo porque está en otro de sus grupos', async () => {
      const b = await guardarGrupo('Grupo B');
      await vincular(estudiante, tutor, false);
      await meter();

      expect((await agregar(estudiante, b)).statusCode).toBe(204);
      expect(await gruposDe()).toEqual([grupo, b].sort());
      expect(await tutoresDe()).toEqual([]);
    });

    const NO_SON_SUYOS: [string, () => Promise<string>][] = [
      [
        'es de otro tutor',
        async () => {
          await vincular(estudiante, otroTutor);
          await meter(await guardarGrupo('Grupo A', otroTutor));
          return estudiante;
        },
      ],
      ['no tiene tutor', () => Promise.resolve(estudiante)],
      ['no existe', () => Promise.resolve(randomUUID())],
      [
        'está suprimido',
        async () => {
          const id = await suprimido();
          await vincular(id);
          return id;
        },
      ],
      [
        'no es estudiante',
        async () => {
          await vincular(otroTutor);
          return otroTutor;
        },
      ],
      [
        'es un registro previo ajeno',
        async () => {
          const id = await registroPrevio();
          await vincular(id, otroTutor);
          return id;
        },
      ],
      ['es una cuenta de prueba', cuentaDePrueba],
      [
        'caso 213: es el mismo tutor, que también es estudiante',
        async () => {
          const rolId = ROLES.find((r) => r.nombre === 'estudiante')!.id;
          await db.usuarioRol.create({
            data: { usuarioId: tutor, rolId, fechaAsignacion: new Date() },
          });
          return tutor;
        },
      ],
    ];
    it.each(NO_SON_SUYOS)(
      'caso 211: si %s, responde el mismo 404 y no cambia nada',
      async (_caso, preparar) => {
        const id = await preparar();
        const antes = await foto(id);

        const r = await agregar(id);

        expect(r.statusCode).toBe(404);
        expect(r.json()).toEqual(noEncontrado(SIN_ESTUDIANTE, `${GRUPOS}/${grupo}/estudiantes`));
        expect(await foto(id)).toEqual(antes);
      },
    );

    it('caso 212: un registro previo suyo debe activarse primero', async () => {
      const id = await registroPrevio();
      await vincular(id);

      const r = await agregar(id);

      expect(r.statusCode).toBe(409);
      expect(r.json().detail).toBe(
        'El estudiante todavía no tiene la cuenta activa. Actívela primero y después agréguelo al grupo.',
      );
      expect(await membresias(id)).toEqual([]);
    });

    it('caso 213: una persona tutora puede ser estudiante en el grupo de otro', async () => {
      const conDosRoles = await guardarPersona(['TUTOR', 'ESTUDIANTE']);
      await vincular(conDosRoles);

      expect((await agregar(conDosRoles)).statusCode).toBe(204);
      expect(await gruposDe(conDosRoles)).toEqual([grupo]);
    });

    describe('caso 214: quien es tutor y administrador', () => {
      let persona: string;
      let token: string;
      let suyo: string;
      beforeEach(async () => {
        persona = await guardarPersona(['TUTOR', 'ADMINISTRADOR', 'ESTUDIANTE']);
        token = await abrirSesion(persona);
        suyo = await guardarGrupo('Grupo propio', persona);
      });

      const VISIBLES: [string, () => Promise<string>, string][] = [
        [
          'un estudiante que no es suyo',
          () => Promise.resolve(estudiante),
          'Ese estudiante no está a su cargo. Asígnese primero como su tutor y después agréguelo al grupo.',
        ],
        [
          'un registro previo que no es suyo',
          registroPrevio,
          'Ese estudiante no está a su cargo. Asígnese primero como su tutor y después agréguelo al grupo.',
        ],
        ['una cuenta de prueba', cuentaDePrueba, 'Es una cuenta de prueba: no se agrega a grupos.'],
        ['sí misma', () => Promise.resolve(persona), 'No puede agregarse a su propio grupo.'],
      ];
      it.each(VISIBLES)('con %s recibe 409 con el motivo', async (_caso, preparar, detail) => {
        const id = await preparar();
        const antes = await foto(id);

        const r = await agregar(id, suyo, token);

        expect(r.statusCode).toBe(409);
        expect(r.json().detail).toBe(detail);
        expect(await foto(id)).toEqual(antes);
      });

      it('con quien no ve en su lista recibe el mismo 404', async () => {
        for (const id of [randomUUID(), await suprimido(), otroTutor]) {
          const r = await agregar(id, suyo, token);
          expect(r.json()).toEqual(noEncontrado(SIN_ESTUDIANTE, `${GRUPOS}/${suyo}/estudiantes`));
        }
      });

      it('con uno suyo, lo agrega', async () => {
        await vincular(estudiante, persona);

        expect((await agregar(estudiante, suyo, token)).statusCode).toBe(204);
        expect(await gruposDe()).toEqual([suyo]);
      });
    });

    it('caso 215: con un grupo ajeno no dice nada del estudiante ni bloquea su cuenta', async () => {
      const ajeno = await guardarGrupo('Grupo ajeno', otroTutor);
      await vincular();
      await meter(ajeno);

      await db.$transaction(async (tx) => {
        await identidad.bloquear(tx, [estudiante]);
        // Si esperara la cuenta, la transacción se cancelaría a los 5 segundos.
        for (const grupoId of [ajeno, randomUUID()])
          for (const id of [estudiante, randomUUID()]) {
            const url = `${GRUPOS}/${grupoId}/estudiantes`;
            expect((await agregar(id, grupoId)).json()).toEqual(noEncontrado(SIN_GRUPO, url));
            expect((await quitar(id, grupoId)).json()).toEqual(
              noEncontrado(SIN_GRUPO, `${url}/${id}`),
            );
          }
      });
      expect(await gruposDe()).toEqual([ajeno]);
    });

    it('caso 216: si algo falla, no queda agregado', async () => {
      await vincular();
      vi.spyOn(identidad, 'estudiantes').mockRejectedValueOnce(new Error('caída'));

      expect((await agregar()).statusCode).toBe(500);
      expect(await membresias()).toEqual([]);
    });

    it.each([
      ['es nuevo', false],
      ['había salido', true],
    ])('caso 216: si falla después de guardarlo y %s, nada cambia', async (_caso, habiaSalido) => {
      await vincular();
      if (habiaSalido) await meter(grupo, estudiante, false);
      const antes = await foto(estudiante);
      const conFalla = new Proxy(db, {
        get: (real, nombre) =>
          nombre === '$transaction'
            ? (trabajo: (tx: Tx) => Promise<unknown>, opciones: object) =>
                real.$transaction(async (tx) => {
                  await trabajo(tx);
                  const where = { usuarioId: estudiante, grupoId: grupo, activo: true };
                  expect(await tx.miembroGrupo.count({ where })).toBe(1);
                  throw new Error('caída');
                }, opciones)
            : Reflect.get(real, nombre),
      });

      const agregado = gruposCon(conFalla).agregar(grupo, estudiante, sesionDe(tutor, 'TUTOR'));

      await expect(agregado).rejects.toThrow('caída');
      expect(await foto(estudiante)).toEqual(antes);
    });
  });

  describe('quitar a un estudiante', () => {
    it('caso 217: sale solo de ese grupo', async () => {
      const b = await guardarGrupo('Grupo B');
      await vincular();
      await meter();
      await meter(b);
      const [cuenta, filas] = await foto(estudiante);

      const r = await quitar();

      expect(r.statusCode).toBe(204);
      expect(r.body).toBe('');
      const [despues, quedan] = await foto(estudiante);
      expect(despues).toEqual(cuenta);
      // La fila queda, inactiva.
      expect(quedan).toEqual(
        (filas as { grupoId: string }[]).map((m) =>
          m.grupoId === grupo ? { ...m, activo: false } : m,
        ),
      );
      expect(await gruposDe()).toEqual([b]);
    });

    it('caso 217: conserva el código, las sesiones, los intentos y el progreso', async () => {
      const id = await guardarPersona(['ESTUDIANTE'], { codigoAccesoHash: randomUUID() });
      await vincular(id);
      await meter(grupo, id);
      await guardarHistorial(id);
      const antes = await historialDe(id);
      for (const dato of Object.values(antes)) expect(dato).not.toHaveLength(0);

      expect((await quitar(id)).statusCode).toBe(204);

      expect(await gruposDe(id)).toEqual([]);
      expect(await historialDe(id)).toEqual(antes);
    });

    it('caso 218: si era su grupo principal, deja de serlo', async () => {
      await vincular();
      await meter();
      await ponerPrincipal(grupo);
      const preferencia = await preferenciaDe();
      const antes = Date.now();

      expect((await quitar()).statusCode).toBe(204);

      const { actualizadoEn, ...resto } = await preferenciaDe();
      expect({ ...resto, actualizadoEn: preferencia.actualizadoEn }).toEqual({
        ...preferencia,
        grupoPrincipalId: null,
      });
      esReciente(actualizadoEn, antes);
    });

    it('caso 218: si el principal es otro grupo, o es de otra persona, no se toca', async () => {
      const b = await guardarGrupo('Grupo B');
      const otraPersona = await guardarPersona(['ESTUDIANTE']);
      for (const [g, id] of [[grupo], [b], [grupo, otraPersona]] as const) await meter(g, id);
      await ponerPrincipal(b);
      await ponerPrincipal(grupo, otraPersona);
      const antes = [await preferenciaDe(), await preferenciaDe(otraPersona)];

      expect((await quitar()).statusCode).toBe(204);

      expect([await preferenciaDe(), await preferenciaDe(otraPersona)]).toEqual(antes);
      expect(await gruposDe(otraPersona)).toEqual([grupo]);
    });

    it('casos 216 y 219: si falla la limpieza del principal, sigue en el grupo', async () => {
      await meter();
      await ponerPrincipal(grupo);
      const antes = await foto(estudiante);
      fallarAlLimpiarElPrincipal();

      expect((await quitar()).statusCode).toBe(500);
      expect(await foto(estudiante)).toEqual(antes);
    });

    it.each<[string, () => Promise<unknown>]>([
      ['sigue siendo suyo', () => vincular()],
      ['ya no tiene ninguna relación con él', () => Promise.resolve()],
      [
        'suprimieron la cuenta después',
        () =>
          db.usuario.update({
            where: { id: estudiante },
            data: { estadoCuenta: SUPRIMIDA, nombreOSeudonimo: 'Cuenta suprimida' },
          }),
      ],
    ])('caso 220: quitarlo otra vez no cambia nada, si %s', async (_caso, preparar) => {
      await meter();
      expect((await quitar()).statusCode).toBe(204);
      await preparar();
      const antes = await foto(estudiante);

      expect((await quitar()).statusCode).toBe(204);
      expect(await foto(estudiante)).toEqual(antes);
    });

    it('caso 221: si nunca estuvo, el mismo 404 que si no existe', async () => {
      await vincular();
      await meter(await guardarGrupo('Grupo B'));

      for (const id of [estudiante, randomUUID()]) {
        const r = await quitar(id);
        expect(r.statusCode).toBe(404);
        expect(r.json()).toEqual(
          noEncontrado(SIN_ESTUDIANTE, `${GRUPOS}/${grupo}/estudiantes/${id}`),
        );
      }
    });

    it('caso 223: otro tutor no lo quita, aunque el estudiante también sea suyo', async () => {
      await meter();
      await vincular(estudiante, otroTutor);

      const r = await quitar(estudiante, grupo, deOtroTutor);

      expect(r.json()).toEqual(
        noEncontrado(SIN_GRUPO, `${GRUPOS}/${grupo}/estudiantes/${estudiante}`),
      );
      expect(await gruposDe()).toEqual([grupo]);
    });
  });

  /** Después de limpiarlo de verdad: así se ve si la transacción lo revierte todo. */
  function fallarAlLimpiarElPrincipal(): void {
    const limpiar = identidad.quitarGrupoPrincipal.bind(identidad);
    vi.spyOn(identidad, 'quitarGrupoPrincipal').mockImplementation(async (...datos) => {
      await limpiar(...datos);
      throw new Error('caída');
    });
  }

  describe('un administrador le retira el estudiante a un tutor', () => {
    let b: string;
    let ajeno: string;
    beforeEach(async () => {
      b = await guardarGrupo('Grupo B');
      ajeno = await guardarGrupo('Grupo A', otroTutor);
      for (const g of [grupo, b, ajeno]) await meter(g);
      await vincular(estudiante, otroTutor);
    });

    it('caso 222: termina el vínculo y sale de todos los grupos de ese tutor', async () => {
      const otraPersona = await guardarPersona(['ESTUDIANTE']);
      await vincular();
      await meter(grupo, otraPersona);
      await ponerPrincipal(b);

      const r = await terminar();

      expect(r.statusCode).toBe(204);
      expect(await tutoresDe()).toEqual([otroTutor]);
      expect(await gruposDe()).toEqual([ajeno]);
      expect(await membresias()).toHaveLength(3);
      expect((await preferenciaDe()).grupoPrincipalId).toBeNull();
      expect(await idsDeLaLista()).toEqual([otraPersona]);
      expect((await ver()).json().estudiantes).toEqual([{ id: otraPersona, nombre: NOMBRE }]);
      expect(await idsDeLaLista(deOtroTutor)).toEqual([estudiante]);
      expect((await pedirCodigo()).statusCode).toBe(404);
    });

    it('caso 222: si el grupo principal es de otro tutor, lo conserva', async () => {
      await vincular();
      await ponerPrincipal(ajeno);
      const antes = await preferenciaDe();

      expect((await terminar()).statusCode).toBe(204);
      expect(await preferenciaDe()).toEqual(antes);
    });

    it('caso 222: si falla un paso, el tutor conserva todo', async () => {
      await vincular();
      await ponerPrincipal(grupo);
      const antes = await foto(estudiante);
      fallarAlLimpiarElPrincipal();

      expect((await terminar()).statusCode).toBe(500);
      expect(await foto(estudiante)).toEqual(antes);
    });

    it('caso 222a: sirve sin un vínculo activo, y repetirlo no cambia nada', async () => {
      await vincular(estudiante, tutor, false);

      expect((await terminar()).statusCode).toBe(204);
      expect(await gruposDe()).toEqual([ajeno]);

      const antes = await foto(estudiante);
      expect((await terminar()).statusCode).toBe(204);
      expect(await foto(estudiante)).toEqual(antes);
    });

    it('caso 222b: quien es tutor y administrador se lo retira también de sus grupos', async () => {
      const persona = await guardarPersona(['TUTOR', 'ADMINISTRADOR']);
      const suyo = await guardarGrupo('Grupo propio', persona);
      await vincular(estudiante, persona);
      await meter(suyo);

      expect((await terminar(await abrirSesion(persona), persona)).statusCode).toBe(204);
      expect(await gruposDe()).toEqual([grupo, b, ajeno].sort());
      expect(await tutoresDe()).toEqual([otroTutor]);
    });

    it('caso 222c: no lo quita de un grupo', async () => {
      expect((await quitar(estudiante, grupo, deAdministrador)).statusCode).toBe(403);
      expect(await gruposDe()).toEqual([grupo, b, ajeno].sort());
    });
  });

  describe('ver un grupo', () => {
    it('casos 224 y 225: trae los que siguen en él, por nombre, y nada más de ellos', async () => {
      const personas = [];
      for (const nombreOSeudonimo of ['Carlos', 'Ana', 'Beatriz'])
        personas.push(await guardarPersona(['ESTUDIANTE'], { nombreOSeudonimo }));
      const [carlos, ana, beatriz] = personas as [string, string, string];
      for (const id of personas) await meter(grupo, id);
      await meter(grupo, await suprimido());
      await meter(grupo, estudiante, false);
      await meter(await guardarGrupo('Grupo B'));

      const r = await ver();

      expect(r.statusCode).toBe(200);
      expect(r.json()).toEqual({
        id: grupo,
        nombre: 'Grupo A',
        estudiantes: [
          { id: ana, nombre: 'Ana' },
          { id: beatriz, nombre: 'Beatriz' },
          { id: carlos, nombre: 'Carlos' },
        ],
      });
    });

    it('caso 224: puede estar vacío', async () => {
      const r = await ver();

      expect(r.statusCode).toBe(200);
      expect(r.json()).toEqual({ id: grupo, nombre: 'Grupo A', estudiantes: [] });
      // El identificador sale como lo guarda la base, aunque llegue en mayúsculas.
      expect((await ver(grupo.toUpperCase())).json()).toEqual(r.json());
    });
  });

  describe('quién es estudiante propio', () => {
    it('caso 226: la lista une los del vínculo y los de los grupos, sin repetir', async () => {
      const [b, ajeno] = [
        await guardarGrupo('Grupo B'),
        await guardarGrupo('Grupo ajeno', otroTutor),
      ];
      const [conVinculo, conTodo, soloEnGrupo] = [
        await guardarPersona(['ESTUDIANTE'], { nombreOSeudonimo: 'Ana' }),
        await guardarPersona(['ESTUDIANTE'], { nombreOSeudonimo: 'Beatriz' }),
        await guardarPersona(['ESTUDIANTE'], { nombreOSeudonimo: 'Carlos' }),
      ];
      await vincular(conVinculo);
      await meter(grupo, conVinculo, false);
      await vincular(conTodo);
      await vincular(conTodo, otroTutor);
      for (const g of [b, grupo, ajeno]) await meter(g, conTodo);
      await vincular(soloEnGrupo, tutor, false);
      await meter(b, soloEnGrupo);
      await meter(ajeno);

      const [A, B] = [
        { id: grupo, nombre: 'Grupo A' },
        { id: b, nombre: 'Grupo B' },
      ];
      const activa = { estado: 'ACTIVA', esMenorDeEdad: false };
      expect(await lista()).toEqual([
        { id: conVinculo, nombre: 'Ana', ...activa, tieneVinculo: true, grupos: [] },
        { id: conTodo, nombre: 'Beatriz', ...activa, tieneVinculo: true, grupos: [A, B] },
        { id: soloEnGrupo, nombre: 'Carlos', ...activa, tieneVinculo: false, grupos: [B] },
      ]);
    });

    it('casos 171 y 227: el tutor termina el vínculo y lo sigue viendo por el grupo', async () => {
      await vincular();
      await meter();
      await ponerPrincipal(grupo);
      const preferencia = await preferenciaDe();

      for (let vez = 1; vez <= 2; vez++) {
        expect((await terminar(deTutor)).statusCode).toBe(204);
        expect(await tutoresDe()).toEqual([]);
        expect(await gruposDe()).toEqual([grupo]);
        expect(await preferenciaDe()).toEqual(preferencia);
      }
      expect(await lista()).toMatchObject([{ id: estudiante, tieneVinculo: false }]);
      expect((await pedirCodigo()).statusCode).toBe(200);
    });

    it('caso 228: lo quita de un grupo y lo ve por el vínculo o por otro grupo', async () => {
      const b = await guardarGrupo('Grupo B');
      const conVinculo = await guardarPersona(['ESTUDIANTE'], { nombreOSeudonimo: 'Ana' });
      await vincular(conVinculo);
      await meter(grupo, conVinculo);
      await meter();
      await meter(b);

      await quitar(conVinculo);
      await quitar();

      expect(await lista()).toMatchObject([
        { id: conVinculo, tieneVinculo: true, grupos: [] },
        { id: estudiante, tieneVinculo: false, grupos: [{ id: b }] },
      ]);
    });

    it('casos 174 y 229: sin vínculo ni grupo, deja de ser suyo', async () => {
      await vincular(estudiante, tutor, false);
      await meter();
      expect(await idsDeLaLista()).toEqual([estudiante]);
      await quitar();
      const antes = await foto(estudiante);

      expect(await lista()).toEqual([]);
      const base = `${ESTUDIANTES}/${estudiante}`;
      const respuestas = [
        [`${base}/codigo`, await pedirCodigo()],
        [`${base}/activacion`, await activar()],
        [`${base}/tutores/${tutor}`, await terminar(deTutor)],
        [`${GRUPOS}/${grupo}/estudiantes`, await agregar()],
      ] as const;
      for (const [instance, r] of respuestas)
        expect(r.json()).toEqual(noEncontrado(SIN_ESTUDIANTE, instance));
      expect((await quitar()).statusCode).toBe(204);
      expect(await foto(estudiante)).toEqual(antes);
    });

    it('casos 230 y 231: con el estudiante de un grupo ajeno, 404 o 403 y sin cambios', async () => {
      const ajeno = await guardarGrupo('Grupo ajeno', otroTutor);
      await meter(ajeno);
      const antes = await foto(estudiante);

      const ocultas = [
        await agregar(),
        await quitar(),
        await quitar(estudiante, ajeno),
        await agregar(estudiante, ajeno),
        await ver(ajeno),
        await pedirCodigo(),
        await activar(),
        await terminar(deTutor),
      ];
      // Quien solo lo tiene en un grupo tampoco usa lo reservado al administrador.
      const reservadas = [];
      for (const token of [deTutor, deOtroTutor])
        reservadas.push(
          await pedir('POST', `${ESTUDIANTES}/${estudiante}/tutores`, token, { tutorId: tutor }),
          await terminar(token, administrador),
          await pedir('POST', `${ESTUDIANTES}/${estudiante}/autorizacion-acudiente`, token, {}),
        );

      expect(ocultas.map((r) => r.statusCode)).toEqual(ocultas.map(() => 404));
      expect(reservadas.map((r) => r.statusCode)).toEqual(reservadas.map(() => 403));
      expect(await lista()).toEqual([]);
      expect((await ver()).json().estudiantes).toEqual([]);
      expect(await foto(estudiante)).toEqual(antes);
    });

    it('caso 232: el administrador ve los tutores y los grupos, con el tutor de cada uno', async () => {
      const tutorSuprimido = await guardarPersona(['TUTOR'], { estadoCuenta: SUPRIMIDA });
      const deSuprimido = await guardarGrupo('Grupo C', tutorSuprimido);
      const ajeno = await guardarGrupo('Grupo B', otroTutor);
      await vincular();
      for (const g of [ajeno, deSuprimido, grupo]) await meter(g);
      await meter(await guardarGrupo('Grupo que dejó'), estudiante, false);

      const vistos = await lista(deAdministrador);

      expect(vistos.find(({ id }) => id === estudiante)).toEqual({
        id: estudiante,
        nombre: NOMBRE,
        estado: 'ACTIVA',
        esMenorDeEdad: false,
        esCuentaDePrueba: false,
        tutores: [{ id: tutor, nombre: 'Tutora Uno' }],
        grupos: [
          { id: grupo, nombre: 'Grupo A', tutor: { id: tutor, nombre: 'Tutora Uno' } },
          { id: ajeno, nombre: 'Grupo B', tutor: { id: otroTutor, nombre: 'Tutor Dos' } },
          // No puede desaparecer: el administrador todavía debe sacar al estudiante.
          {
            id: deSuprimido,
            nombre: 'Grupo C',
            tutor: { id: tutorSuprimido, nombre: 'Cuenta suprimida' },
          },
        ],
      });
    });
  });

  describe('carreras', () => {
    const estudiantesEn = (tx: Tx) => new GruposService(baseEn(tx), identidad);
    const gruposEn = (tx: Tx) => gruposCon(baseEn(tx));
    const agregarEn =
      (grupoId = grupo, tutorId = tutor) =>
      (tx: Tx) =>
        gruposEn(tx).agregar(grupoId, estudiante, sesionDe(tutorId, 'TUTOR'));
    const quitarEn = (tx: Tx) => gruposEn(tx).quitar(grupo, estudiante, tutor);
    const retirarEn = (tx: Tx) =>
      estudiantesEn(tx).terminarVinculo(
        estudiante,
        tutor,
        sesionDe(administrador, 'ADMINISTRADOR'),
      );
    const regenerarEn = (tx: Tx) =>
      estudiantesEn(tx).regenerarCodigo(estudiante, sesionDe(tutor, 'TUTOR'));
    /** La base conserva las filas de otras corridas: uno ocupado abortaría la transacción. */
    async function codigoLibre(): Promise<string> {
      const codigo = codigos.generar();
      const codigoAccesoHash = codigos.huella(codigo);
      return (await db.usuario.count({ where: { codigoAccesoHash } })) ? codigoLibre() : codigo;
    }
    const huella = async () =>
      (await db.usuario.findUniqueOrThrow({ where: { id: estudiante } })).codigoAccesoHash;

    it('caso 233: si sale del último grupo primero, el código no cambia', async () => {
      await meter();
      vi.mocked(codigos.generar).mockReturnValueOnce(await codigoLibre());

      await expect(enCarrera(db, quitarEn, regenerarEn)).rejects.toMatchObject({ status: 404 });
      expect(await huella()).toBeNull();
    });

    it('caso 233: si el código cambia primero, vale', async () => {
      await meter();
      const libre = await codigoLibre();
      vi.mocked(codigos.generar).mockReturnValueOnce(libre);

      await enCarrera(db, regenerarEn, quitarEn);

      expect(await huella()).toBe(codigos.huella(libre));
      expect(await gruposDe()).toEqual([]);
    });

    it.each([
      ['caso 234: sin grupos', false],
      ['caso 234a: ya en un grupo del tutor', true],
    ])('%s, si el administrador lo retira primero, el tutor recibe 404', async (_caso, enGrupo) => {
      await vincular();
      if (enGrupo) await meter(await guardarGrupo('Grupo B'));

      const agregado = enCarrera(db, retirarEn, agregarEn());

      await expect(agregado).rejects.toMatchObject({ status: 404 });
      expect(await gruposDe()).toEqual([]);
      expect(await lista()).toEqual([]);
    });

    it.each([
      ['caso 234: sin grupos', false],
      ['caso 234a: ya en un grupo del tutor', true],
    ])('%s, si el tutor lo agrega primero, igual queda fuera', async (_caso, enGrupo) => {
      await vincular();
      if (enGrupo) await meter(await guardarGrupo('Grupo B'));

      await enCarrera(db, agregarEn(), retirarEn);

      expect(await membresias()).toHaveLength(enGrupo ? 2 : 1);
      expect(await gruposDe()).toEqual([]);
      expect(await lista()).toEqual([]);
    });

    it('caso 235: dos veces a la vez, una sola fila', async () => {
      await vincular();

      await enCarrera(db, agregarEn(), agregarEn());

      expect(await membresias()).toMatchObject([{ grupoId: grupo, activo: true }]);
    });

    it('caso 235: agregar y quitar a la vez deja lo último que se guardó', async () => {
      await vincular();

      await enCarrera(db, agregarEn(), quitarEn);
      expect(await membresias()).toMatchObject([{ grupoId: grupo, activo: false }]);

      await agregar();
      await enCarrera(db, quitarEn, agregarEn());
      expect(await membresias()).toMatchObject([{ grupoId: grupo, activo: true }]);
    });

    it('caso 236: dos tutores lo agregan a la vez, y queda en los dos grupos', async () => {
      const ajeno = await guardarGrupo('Grupo A', otroTutor);
      await vincular();
      await vincular(estudiante, otroTutor);

      await enCarrera(db, agregarEn(), agregarEn(ajeno, otroTutor));

      expect(await gruposDe()).toEqual([grupo, ajeno].sort());
    });

    /** Todo lo que pudo cambiar mientras se arma una respuesta. */
    async function retirarYRenombrar(): Promise<void> {
      expect((await terminar()).statusCode).toBe(204);
      for (const id of [estudiante, tutor])
        await db.usuario.update({ where: { id }, data: { nombreOSeudonimo: 'Nombre posterior' } });
      await db.grupo.update({ where: { id: grupo }, data: { nombre: 'Grupo posterior' } });
    }

    it.each([
      ['su lista', () => lista(), []],
      [
        'un grupo',
        async () => (await ver()).json(),
        () => ({ id: grupo, nombre: 'Grupo posterior', estudiantes: [] }),
      ],
    ])(
      'caso 237: si pierde al estudiante mientras se arma %s, no recibe su nombre nuevo',
      async (_caso, leer, despues) => {
        await vincular();
        await meter();
        const antes = await leer();
        expect(JSON.stringify(antes)).toContain(estudiante);
        const deVerdad = identidad.estudiantes.bind(identidad);
        vi.spyOn(identidad, 'estudiantes').mockImplementationOnce(async (...datos) => {
          await retirarYRenombrar();
          return deVerdad(...datos);
        });

        expect(await leer()).toEqual(antes);
        expect(await leer()).toEqual(typeof despues === 'function' ? despues() : despues);
      },
    );

    it('caso 237: la lista del administrador también es de un solo instante', async () => {
      await vincular();
      await meter();
      const suyo = async () => (await lista(deAdministrador)).find(({ id }) => id === estudiante);
      const antes = await suyo();
      const deVerdad = identidad.estudiantes.bind(identidad);
      vi.spyOn(identidad, 'estudiantes').mockImplementationOnce(async (...datos) => {
        const cuentas = await deVerdad(...datos);
        await retirarYRenombrar();
        return cuentas;
      });

      expect(await suyo()).toEqual(antes);
      expect(await suyo()).toMatchObject({ nombre: 'Nombre posterior', tutores: [], grupos: [] });
    });

    it('caso 238: si suprimen la cuenta mientras se agrega, no queda en el grupo', async () => {
      await vincular();
      // RN-19: la supresión bloquea antes la cuenta.
      const suprimir = async (tx: Tx) => {
        await identidad.bloquear(tx, [estudiante]);
        await tx.usuario.update({
          where: { id: estudiante },
          data: { estadoCuenta: SUPRIMIDA, nombreOSeudonimo: 'Cuenta suprimida' },
        });
      };

      await expect(enCarrera(db, suprimir, agregarEn())).rejects.toMatchObject({ status: 404 });
      expect(await membresias()).toEqual([]);
    });

    it('caso 239: por la API, todo a la vez y sin interbloqueos', async () => {
      const [b, ajeno] = [await guardarGrupo('Grupo B'), await guardarGrupo('Grupo A', otroTutor)];
      const conDosRoles = await guardarPersona(['TUTOR', 'ESTUDIANTE']);
      for (const id of [estudiante, conDosRoles]) {
        await vincular(id);
        await vincular(id, otroTutor);
        await meter(grupo, id);
      }
      const asignar = (id: string, tutorId: string) =>
        pedir('POST', `${ESTUDIANTES}/${id}/tutores`, deAdministrador, { tutorId });

      const respuestas = await Promise.all([
        agregar(estudiante, b),
        agregar(estudiante, ajeno, deOtroTutor),
        agregar(conDosRoles, b),
        quitar(),
        quitar(conDosRoles),
        pedirCodigo(estudiante, deAdministrador),
        asignar(estudiante, conDosRoles),
        asignar(conDosRoles, tutor),
        pedir('POST', GRUPOS, deTutor, { nombre: 'Grupo nuevo' }),
        lista(),
        lista(deAdministrador),
        ver(),
        agregar(conDosRoles, ajeno, deOtroTutor),
        agregar(estudiante, b),
      ]);

      const estados = respuestas.flatMap((r) => ('statusCode' in r ? [r.statusCode] : []));
      expect(estados).toEqual([204, 204, 204, 204, 204, 200, 204, 204, 201, 200, 204, 204]);
      for (const id of [estudiante, conDosRoles])
        expect(await gruposDe(id)).toEqual([b, ajeno].sort());

      // Con el retiro en medio, el orden decide si el tutor alcanza a agregarlo. Nunca lo conserva.
      const [retiro, ...otras] = await Promise.all([
        terminar(),
        agregar(),
        agregar(estudiante, b),
        quitar(estudiante, b),
        agregar(estudiante, ajeno, deOtroTutor),
      ]);
      expect(retiro!.statusCode).toBe(204);
      for (const r of otras) expect([204, 404]).toContain(r.statusCode);
      expect(await gruposDe()).toEqual([ajeno]);
    });
  });
});
