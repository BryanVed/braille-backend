import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { inject, vi } from 'vitest';
import { ROLES } from '../../src/carga-inicial/catalogo.js';
import type { SesionVigente } from '../../src/comun/acceso.js';
import type { NombreRol } from '../../src/comun/roles.js';
import type { Configuracion } from '../../src/config/configuracion.js';
import type { EstadoCuenta, MedioAcceso, Prisma } from '../../src/generated/prisma/client.js';
import { GruposService } from '../../src/grupos/grupos.service.js';
import { AUTORIZACION_DATOS } from '../../src/identidad/autorizacion-datos.js';
import { CodigosService } from '../../src/identidad/codigos.service.js';
import { IdentidadService } from '../../src/identidad/identidad.service.js';
import { SesionesService } from '../../src/identidad/sesiones.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { crearApp } from '../soporte/crear-app.js';
import { baseEn, enCarrera, soloLaPrimeraVezEn } from './soporte/carrera.js';

// Los vínculos, el código nuevo y la cuenta de prueba sobre `braille_pruebas_api`. Guarda filas: cada
// prueba crea sus personas. Los datos inválidos se prueban en `test/tutores-y-codigo.e2e-spec.ts`.
const ESTUDIANTES = '/v1/estudiantes';
const NOMBRE = 'Persona Ficticia';
const NO_PUEDE_SER_TUTOR =
  'Esa persona no puede ser tutora de este estudiante. Elija a otra de la lista.';
const ES_DE_PRUEBA = 'Es una cuenta de prueba: no lleva tutor ni código.';

describe('Tutores, código nuevo y cuenta de prueba con PostgreSQL (RF-27, RN-02, RN-06, RN-21)', () => {
  let app: NestFastifyApplication;
  let db: PrismaService;
  let codigos: CodigosService;
  const registro: string[] = [];
  /** Datos que ninguna prueba puede dejar en el registro. */
  const secretos = new Set<string>();
  let administrador: string;
  let tutor: string;
  let estudiante: string;
  let deAdministrador: string;
  let deTutor: string;

  beforeAll(async () => {
    db = new PrismaService({ urlBaseDeDatos: inject('urlBaseDePruebasApi') } as Configuracion);
    app = await crearApp({ base: db, registro });
    codigos = app.get(CodigosService, { strict: false });
  });
  afterAll(() => app?.close());
  beforeEach(async () => {
    registro.length = 0;
    secretos.clear();
    secretos.add(NOMBRE);
    vi.spyOn(codigos, 'generar');
    administrador = await guardarPersona(['ADMINISTRADOR']);
    tutor = await guardarPersona(['TUTOR']);
    estudiante = await guardarPersona(['ESTUDIANTE'], { codigoAccesoHash: await huellaLibre() });
    deAdministrador = await abrirSesion(administrador);
    deTutor = await abrirSesion(tutor);
  });
  afterEach(() => {
    for (const { value } of vi.mocked(codigos.generar).mock.results) secretos.add(String(value));
    vi.restoreAllMocks();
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
        nombreOSeudonimo:
          cambios.estadoCuenta === 'ELIMINADA_O_ANONIMIZADA' ? 'Cuenta suprimida' : NOMBRE,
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
  const registroPrevio = () =>
    guardarPersona(['ESTUDIANTE'], { esMenorEdad: true, estadoCuenta: 'PREREGISTRO_MENOR' });
  const cuentaDePrueba = () => guardarPersona(['ESTUDIANTE'], { esCuentaPrueba: true });

  /** La base conserva las filas de otras corridas: uno al azar podría estar ocupado. */
  async function codigoLibre(): Promise<string> {
    const codigo = codigos.generar();
    const codigoAccesoHash = codigos.huella(codigo);
    return (await db.usuario.count({ where: { codigoAccesoHash } })) ? codigoLibre() : codigo;
  }
  const huellaLibre = async () => codigos.huella(await codigoLibre());

  const vincular = (estudianteId = estudiante, tutorId = tutor, activo = true) =>
    db.vinculoTutorEstudiante.create({
      data: { tutorId, estudianteId, fechaAsignacion: new Date(0), activo },
    });
  const vinculosDe = (estudianteId = estudiante) =>
    db.vinculoTutorEstudiante.findMany({
      where: { estudianteId },
      orderBy: { tutorId: 'asc' },
    });
  /** Lo deja en un grupo nuevo de ese tutor, o como quien ya salió de él. */
  async function meterEnGrupo(estudianteId = estudiante, tutorId = tutor, activo = true) {
    const { id: metodologiaId } = await db.metodologia.findFirstOrThrow();
    const ahora = new Date();
    const { id } = await db.grupo.create({
      data: {
        nombre: 'Grupo Ficticio',
        tutorId,
        metodologiaId,
        fechaCreacion: ahora,
        miembros: { create: { usuarioId: estudianteId, fechaIngreso: ahora, activo } },
      },
    });
    return id;
  }
  /** Los grupos en los que sigue. */
  const gruposDe = async (usuarioId = estudiante) =>
    (await db.miembroGrupo.findMany({ where: { usuarioId, activo: true } })).map((m) => m.grupoId);
  /** Quiénes tienen un vínculo activo, en orden. */
  const tutoresDe = async (estudianteId = estudiante) =>
    (await vinculosDe(estudianteId)).filter((v) => v.activo).map((v) => v.tutorId);

  async function abrirSesion(usuarioId: string, medio: MedioAcceso = 'CONTRASENA') {
    const token = await app.get(SesionesService, { strict: false }).abrir(db, { usuarioId, medio });
    secretos.add(token!);
    return token!;
  }
  /** Lo que recibe un servicio de quien hace la petición. */
  const sesionDe = (id: string, ...roles: NombreRol[]) =>
    ({ usuario: { id, nombre: NOMBRE }, roles }) as SesionVigente;

  type Metodo = 'GET' | 'POST' | 'DELETE';
  const pedir = (method: Metodo, url: string, token: string, payload?: object) =>
    app.inject({ method, url, payload, headers: { cookie: `__Host-sesion_acceso=${token}` } });
  const asignar = (tutorId = tutor, estudianteId = estudiante, token = deAdministrador) =>
    pedir('POST', `${ESTUDIANTES}/${estudianteId}/tutores`, token, { tutorId });
  const terminar = (token = deAdministrador, tutorId = tutor, estudianteId = estudiante) =>
    pedir('DELETE', `${ESTUDIANTES}/${estudianteId}/tutores/${tutorId}`, token);
  const pedirCodigo = (token = deTutor, estudianteId = estudiante) =>
    pedir('POST', `${ESTUDIANTES}/${estudianteId}/codigo`, token);
  const crearDePrueba = (token = deAdministrador, en = app) =>
    en.inject({
      method: 'POST',
      url: `${ESTUDIANTES}/cuentas-de-prueba`,
      payload: { nombre: ` ${NOMBRE} ` },
      headers: { cookie: `__Host-sesion_acceso=${token}` },
    });
  const crearCon = (tutorId: string | undefined, token = deAdministrador) =>
    pedir('POST', ESTUDIANTES, token, {
      nombre: NOMBRE,
      edad: 47,
      autorizacion: { confirmada: true, version: AUTORIZACION_DATOS.version },
      tutorId,
    });
  const lista = async (token = deTutor): Promise<string[]> =>
    (await pedir('GET', ESTUDIANTES, token)).json().map(({ id }: { id: string }) => id);
  const cuentaDe = (id = estudiante) =>
    db.usuario.findUniqueOrThrow({
      where: { id },
      include: {
        roles: { include: { rol: true } },
        autorizaciones: true,
        preferencia: true,
        vinculosComoEstudiante: true,
        sesionesAcceso: true,
      },
    });

  describe('elegir el tutor', () => {
    it('caso 166: un administrador lo elige al crear la cuenta', async () => {
      const r = await crearCon(tutor);

      expect(r.statusCode).toBe(201);
      expect(r.json()).toEqual({
        id: expect.any(String),
        nombre: NOMBRE,
        codigo: expect.stringMatching(/^[0-9]{6}$/),
      });
      expect(await tutoresDe(r.json().id)).toEqual([tutor]);
      expect(await lista()).toEqual([r.json().id]);
    });

    it('caso 166: el vínculo va en la misma transacción que la cuenta', async () => {
      const identidad = app.get(IdentidadService, { strict: false });
      const crearDeVerdad = identidad.crearEstudiante.bind(identidad);
      vi.spyOn(identidad, 'crearEstudiante').mockImplementation(async (tx, ...datos) => {
        const estudianteId = await crearDeVerdad(tx, ...datos);
        const vinculo = { tutorId: tutor, estudianteId, fechaAsignacion: new Date() };
        await tx.vinculoTutorEstudiante.create({ data: vinculo });
        return estudianteId;
      });

      // Falla el último paso, porque el vínculo ya existe: no queda nada.
      expect((await crearCon(tutor)).statusCode).toBe(500);
      expect(await db.usuario.count({ where: { creadoPorId: administrador } })).toBe(0);
      expect(await db.vinculoTutorEstudiante.count({ where: { tutorId: tutor } })).toBe(0);
    });

    it('caso 167: lo asigna después, y los que ya tenía siguen', async () => {
      const otro = await guardarPersona(['TUTOR']);
      await vincular(estudiante, otro);
      const antes = Date.now();

      const r = await asignar();

      expect(r.statusCode).toBe(204);
      expect(r.body).toBe('');
      expect(await tutoresDe()).toEqual([tutor, otro].sort());
      const vinculo = (await vinculosDe()).find((v) => v.tutorId === tutor)!;
      expect(vinculo.fechaAsignacion.getTime()).toBeGreaterThanOrEqual(antes);
      expect(vinculo.fechaAsignacion.getTime()).toBeLessThanOrEqual(Date.now());
      expect(await lista()).toEqual([estudiante]);
    });

    it('caso 167: también a un registro previo, y a quien es tutor y administrador', async () => {
      const previo = await registroPrevio();
      const conDosRoles = await guardarPersona(['TUTOR', 'ADMINISTRADOR']);

      const respuestas = [
        await asignar(tutor, previo),
        await asignar(conDosRoles, estudiante, await abrirSesion(conDosRoles)),
      ];

      expect(respuestas.map((r) => r.statusCode)).toEqual([204, 204]);
      expect(await tutoresDe(previo)).toEqual([tutor]);
      expect(await tutoresDe()).toEqual([conDosRoles]);
    });

    it('caso 167: el identificador puede llegar en mayúsculas', async () => {
      expect((await asignar(tutor.toUpperCase(), estudiante.toUpperCase())).statusCode).toBe(204);
      expect((await pedirCodigo(deTutor, estudiante.toUpperCase())).statusCode).toBe(200);
      expect((await terminar(deTutor, tutor.toUpperCase())).statusCode).toBe(204);
      expect(await tutoresDe()).toEqual([]);
    });

    it('caso 168: asignarlo otra vez no cambia nada', async () => {
      await vincular();

      expect((await asignar()).statusCode).toBe(204);
      expect(await vinculosDe()).toEqual([
        {
          tutorId: tutor,
          estudianteId: estudiante,
          activo: true,
          fechaAsignacion: new Date(0),
        },
      ]);
    });

    it('caso 168: después de terminar el vínculo, reactiva la misma fila', async () => {
      await vincular(estudiante, tutor, false);
      const antes = Date.now();

      expect((await asignar()).statusCode).toBe(204);

      const vinculos = await vinculosDe();
      expect(vinculos).toMatchObject([{ tutorId: tutor, activo: true }]);
      expect(vinculos[0]!.fechaAsignacion.getTime()).toBeGreaterThanOrEqual(antes);
      expect(await lista()).toEqual([estudiante]);
    });

    it('caso 168: dos asignaciones a la vez dejan una sola fila, activa', async () => {
      const con = (tx: Prisma.TransactionClient) =>
        new GruposService(baseEn(tx), app.get(IdentidadService, { strict: false })).asignarTutor(
          estudiante,
          tutor,
          sesionDe(administrador, 'ADMINISTRADOR'),
        );

      await enCarrera(db, con, con);

      expect(await vinculosDe()).toMatchObject([{ tutorId: tutor, activo: true }]);
    });

    const NO_SIRVEN: [string, () => Promise<string>][] = [
      ['no existe', () => Promise.resolve(randomUUID())],
      ['es un estudiante', () => guardarPersona(['ESTUDIANTE'])],
      ['es un administrador que no es tutor', () => guardarPersona(['ADMINISTRADOR'])],
      [
        'está pendiente de aprobación',
        () => guardarPersona(['TUTOR'], { estadoCuenta: 'PENDIENTE_APROBACION' }),
      ],
      [
        'tiene la cuenta suprimida',
        () => guardarPersona(['TUTOR'], { estadoCuenta: 'ELIMINADA_O_ANONIMIZADA' }),
      ],
    ];
    it.each(NO_SIRVEN)('caso 169: si el tutor elegido %s, responde 409', async (_c, preparar) => {
      const elegido = await preparar();

      const respuestas = [await asignar(elegido), await crearCon(elegido)];

      for (const r of respuestas) {
        expect(r.statusCode).toBe(409);
        expect(r.json().detail).toBe(NO_PUEDE_SER_TUTOR);
      }
      expect(await vinculosDe()).toEqual([]);
      expect(await db.usuario.count({ where: { creadoPorId: administrador } })).toBe(0);
    });

    it('caso 169: nadie es tutor de sí mismo', async () => {
      const conDosRoles = await guardarPersona(['ESTUDIANTE', 'TUTOR']);

      const r = await asignar(conDosRoles, conDosRoles);

      expect(r.statusCode).toBe(409);
      expect(r.json().detail).toBe(NO_PUEDE_SER_TUTOR);
      expect(await vinculosDe(conDosRoles)).toEqual([]);
    });

    it('caso 169: si al tutor le suprimen la cuenta en ese momento, no queda asignado', async () => {
      const suprimir = (tx: Prisma.TransactionClient) =>
        tx.usuario.update({
          where: { id: tutor },
          data: {
            estadoCuenta: 'ELIMINADA_O_ANONIMIZADA',
            nombreOSeudonimo: 'Cuenta suprimida',
          },
        });

      const asignacion = enCarrera(db, suprimir, (tx) =>
        new GruposService(baseEn(tx), app.get(IdentidadService, { strict: false })).asignarTutor(
          estudiante,
          tutor,
          sesionDe(administrador, 'ADMINISTRADOR'),
        ),
      );

      await expect(asignacion).rejects.toMatchObject({ status: 409 });
      expect(await vinculosDe()).toEqual([]);
    });

    it.each(['existe', 'no existe'])(
      'caso 170: un tutor no se asigna a un estudiante que %s',
      async (caso) => {
        const id = caso === 'existe' ? estudiante : randomUUID();

        const r = await asignar(tutor, id, deTutor);

        expect(r.statusCode).toBe(403);
        expect(await vinculosDe(id)).toEqual([]);
      },
    );
  });

  describe('terminar el vínculo', () => {
    it.each(['un administrador', 'el mismo tutor'])(
      'caso 171: sin grupos de ese tutor, lo termina %s',
      async (quien) => {
        const otro = await guardarPersona(['TUTOR']);
        const otroEstudiante = await guardarPersona(['ESTUDIANTE']);
        await vincular();
        await vincular(estudiante, otro);
        await vincular(otroEstudiante);
        // Que esté en el grupo de otro tutor, o que haya salido de uno de este, no cambia nada.
        const ajeno = await meterEnGrupo(estudiante, otro);
        await meterEnGrupo(estudiante, tutor, false);
        const antes = await cuentaDe();

        const r = await terminar(quien === 'el mismo tutor' ? deTutor : deAdministrador);

        expect(r.statusCode).toBe(204);
        expect(r.body).toBe('');
        expect(await lista()).toEqual([otroEstudiante]);
        expect(await lista(await abrirSesion(otro))).toEqual([estudiante]);
        // La fila queda, inactiva, y la cuenta no cambia.
        expect(await vinculosDe()).toHaveLength(2);
        expect(await tutoresDe()).toEqual([otro]);
        expect(await gruposDe()).toEqual([ajeno]);
        expect(await cuentaDe()).toEqual({ ...antes, vinculosComoEstudiante: expect.any(Array) });
      },
    );

    it('un administrador termina uno que no existe o ya terminó: 204, sin cambios', async () => {
      const sinVinculo = await terminar();
      await vincular(estudiante, tutor, false);
      const yaTerminado = await terminar();

      expect([sinVinculo.statusCode, yaTerminado.statusCode]).toEqual([204, 204]);
      expect(await vinculosDe()).toMatchObject([{ activo: false }]);
    });

    it('caso 172: un tutor no termina el de otro, exista o no', async () => {
      const otro = await guardarPersona(['TUTOR']);
      await vincular();
      await vincular(estudiante, otro);

      const respuestas = [
        await terminar(deTutor, otro),
        await terminar(deTutor, randomUUID()),
        await terminar(deTutor, otro, randomUUID()),
      ];

      for (const r of respuestas) {
        expect(r.statusCode).toBe(403);
        expect(r.json().detail).toBe('Solo puede terminar su propio vínculo con el estudiante.');
      }
      expect(await tutoresDe()).toEqual([tutor, otro].sort());
    });
  });

  describe('el código nuevo', () => {
    it.each(['su tutor', 'un administrador'])('caso 173: lo genera %s', async (quien) => {
      await vincular();
      const antes = await cuentaDe();

      const r = await pedirCodigo(quien === 'su tutor' ? deTutor : deAdministrador);

      expect(r.statusCode).toBe(200);
      expect(r.json()).toEqual({ codigo: expect.stringMatching(/^[0-9]{6}$/) });
      expect(r.headers['cache-control']).toBe('no-store');
      const huella = codigos.huella(r.json().codigo);
      expect(huella).not.toBe(antes.codigoAccesoHash);
      expect(await cuentaDe()).toEqual({ ...antes, codigoAccesoHash: huella });
      expect(await db.usuario.count({ where: { codigoAccesoHash: antes.codigoAccesoHash } })).toBe(
        0,
      );
    });

    it('caso 173: cierra solo las sesiones de esa persona abiertas con código', async () => {
      const conDosRoles = await guardarPersona(['ESTUDIANTE', 'TUTOR']);
      const otra = await guardarPersona(['ESTUDIANTE']);
      await vincular(conDosRoles);
      await abrirSesion(conDosRoles, 'CODIGO');
      await abrirSesion(conDosRoles, 'CODIGO');
      await abrirSesion(conDosRoles, 'CONTRASENA');
      await abrirSesion(otra, 'CODIGO');

      expect((await pedirCodigo(deTutor, conDosRoles)).statusCode).toBe(200);

      expect((await cuentaDe(conDosRoles)).sesionesAcceso.map((s) => s.medio)).toEqual([
        'CONTRASENA',
      ]);
      expect((await cuentaDe(otra)).sesionesAcceso).toHaveLength(1);
    });

    it('caso 173: si algo falla, siguen el código anterior y sus sesiones', async () => {
      await vincular();
      await abrirSesion(estudiante, 'CODIGO');
      const antes = await cuentaDe();
      const sesiones = app.get(SesionesService, { strict: false });
      const cerrarDeVerdad = sesiones.cerrarTodas.bind(sesiones);
      vi.spyOn(sesiones, 'cerrarTodas').mockImplementation(async (...datos) => {
        await cerrarDeVerdad(...datos);
        throw new Error('caída');
      });

      expect((await pedirCodigo()).statusCode).toBe(500);
      expect(await cuentaDe()).toEqual(antes);
    });

    it('caso 173: si sale el de otra cuenta o el que ya tenía, genera otro', async () => {
      await vincular();
      await abrirSesion(estudiante, 'CODIGO');
      const deOtra = await codigoLibre();
      const otra = await guardarPersona(['ESTUDIANTE'], {
        codigoAccesoHash: codigos.huella(deOtra),
      });
      const actual = await codigoLibre();
      await db.usuario.update({
        where: { id: estudiante },
        data: { codigoAccesoHash: codigos.huella(actual) },
      });
      const libre = await codigoLibre();
      vi.mocked(codigos.generar)
        .mockClear()
        .mockReturnValueOnce(deOtra)
        .mockReturnValueOnce(actual)
        .mockReturnValueOnce(libre);

      const r = await pedirCodigo();

      expect(r.statusCode).toBe(200);
      expect(r.json()).toEqual({ codigo: libre });
      expect(codigos.generar).toHaveBeenCalledTimes(3);
      expect(await cuentaDe()).toMatchObject({
        codigoAccesoHash: codigos.huella(libre),
        sesionesAcceso: [],
      });
      expect((await cuentaDe(otra)).codigoAccesoHash).toBe(codigos.huella(deOtra));
    });

    it('un registro previo todavía no lleva código', async () => {
      const previo = await registroPrevio();
      await vincular(previo);

      const respuestas = [
        await pedirCodigo(deTutor, previo),
        await pedirCodigo(deAdministrador, previo),
      ];

      for (const r of respuestas) {
        expect(r.statusCode).toBe(409);
        expect(r.json().detail).toBe(
          'El estudiante todavía no tiene la cuenta activa. Actívela primero.',
        );
      }
      expect((await cuentaDe(previo)).codigoAccesoHash).toBeNull();
    });
  });

  describe('caso 174: el estudiante que no se puede usar', () => {
    const conEstado = (estadoCuenta: EstadoCuenta) => () =>
      guardarPersona(['ESTUDIANTE'], { estadoCuenta });
    const vinculado =
      (preparar: () => Promise<string>, activo = true) =>
      async () => {
        const id = await preparar();
        await vincular(id, tutor, activo);
        return id;
      };
    const inexistentes: [string, () => Promise<string>][] = [
      ['no existe', () => Promise.resolve(randomUUID())],
      ['está suprimido', vinculado(conEstado('ELIMINADA_O_ANONIMIZADA'))],
      ['no es estudiante', vinculado(() => guardarPersona(['TUTOR']))],
    ];
    const ajenos: [string, () => Promise<string>][] = [
      [
        'es de otro tutor',
        async () => {
          const id = await guardarPersona(['ESTUDIANTE']);
          const otro = await guardarPersona(['TUTOR']);
          await vincular(id, otro);
          await meterEnGrupo(id, otro);
          return id;
        },
      ],
      ['no tiene tutor', () => guardarPersona(['ESTUDIANTE'])],
      ['ya no tiene el vínculo', vinculado(() => guardarPersona(['ESTUDIANTE']), false)],
      [
        'ya no tiene el vínculo y salió de su grupo',
        async () => {
          const id = await guardarPersona(['ESTUDIANTE']);
          await vincular(id, tutor, false);
          await meterEnGrupo(id, tutor, false);
          return id;
        },
      ],
      ['es una cuenta de prueba', cuentaDePrueba],
      ['es un registro previo ajeno', registroPrevio],
      ['es el mismo tutor', () => Promise.resolve(tutor)],
    ];
    const foto = async (id: string) => [
      await db.usuario.findUnique({ where: { id } }),
      await vinculosDe(id),
      await db.miembroGrupo.findMany({ where: { usuarioId: id } }),
    ];
    const noEncontrado = (instance: string) => ({
      type: 'about:blank',
      title: 'Recurso no encontrado',
      status: 404,
      detail: 'No encontramos a ese estudiante. Vuelva a la lista y elíjalo otra vez.',
      instance,
    });

    it.each([...inexistentes, ...ajenos])(
      'si %s, un tutor recibe el mismo 404 en todas las operaciones',
      async (_caso, preparar) => {
        const id = await preparar();
        const antes = await foto(id);

        const respuestas = [
          [`${id}/codigo`, await pedirCodigo(deTutor, id)],
          [`${id}/tutores/${tutor}`, await terminar(deTutor, tutor, id)],
        ] as const;

        for (const [ruta, r] of respuestas) {
          expect(r.statusCode).toBe(404);
          expect(r.json()).toEqual(noEncontrado(`${ESTUDIANTES}/${ruta}`));
          expect(r.headers['content-type']).toContain('application/problem+json');
        }
        expect(await foto(id)).toEqual(antes);
      },
    );

    it.each(inexistentes)('si %s, un administrador también', async (_caso, preparar) => {
      const id = await preparar();
      const antes = await foto(id);

      const respuestas = [
        [`${id}/codigo`, await pedirCodigo(deAdministrador, id)],
        [`${id}/tutores/${tutor}`, await terminar(deAdministrador, tutor, id)],
        [`${id}/tutores`, await asignar(tutor, id)],
      ] as const;

      for (const [ruta, r] of respuestas) {
        expect(r.statusCode).toBe(404);
        expect(r.json()).toEqual(noEncontrado(`${ESTUDIANTES}/${ruta}`));
      }
      expect(await foto(id)).toEqual(antes);
    });
  });

  describe('carreras', () => {
    const con = (tx: Prisma.TransactionClient) =>
      new GruposService(baseEn(tx), app.get(IdentidadService, { strict: false }));
    const regenerar = (tx: Prisma.TransactionClient) =>
      con(tx).regenerarCodigo(estudiante, sesionDe(tutor, 'TUTOR'));
    const terminarEn = (tx: Prisma.TransactionClient) =>
      con(tx).terminarVinculo(estudiante, tutor, sesionDe(administrador, 'ADMINISTRADOR'));

    // Libres: uno ocupado abortaría la transacción que controla `enCarrera`.
    beforeEach(async () => {
      const [uno, otro] = [await codigoLibre(), await codigoLibre()];
      vi.mocked(codigos.generar).mockReturnValueOnce(uno).mockReturnValueOnce(otro);
    });

    // Termina un administrador, así que sale también de los grupos de ese tutor (caso 222).
    it.each([
      ['sin grupos', () => Promise.resolve()],
      ['en un grupo del tutor', () => meterEnGrupo()],
    ])(
      'caso 175: %s, si el vínculo termina primero, el tutor recibe 404 y el código no cambia',
      async (_c, preparar) => {
        await vincular();
        await preparar();
        const antes = await cuentaDe();

        await expect(enCarrera(db, terminarEn, regenerar)).rejects.toMatchObject({ status: 404 });

        expect((await cuentaDe()).codigoAccesoHash).toBe(antes.codigoAccesoHash);
        expect(await tutoresDe()).toEqual([]);
        expect(await gruposDe()).toEqual([]);
      },
    );

    it('caso 175: si el código cambia primero, el cambio vale y el vínculo termina', async () => {
      await vincular();
      let nuevo = '';

      await enCarrera(db, async (tx) => void (nuevo = (await regenerar(tx)).codigo), terminarEn);

      expect((await cuentaDe()).codigoAccesoHash).toBe(codigos.huella(nuevo));
      expect(await tutoresDe()).toEqual([]);
    });

    it('caso 176: de dos códigos generados a la vez, solo sirve el último', async () => {
      await vincular();
      let primero = '';

      const { codigo: ultimo } = await enCarrera(
        db,
        async (tx) => void (primero = (await regenerar(tx)).codigo),
        regenerar,
      );

      expect(ultimo).not.toBe(primero);
      expect((await cuentaDe()).codigoAccesoHash).toBe(codigos.huella(ultimo));
      const quedan = { codigoAccesoHash: codigos.huella(primero) };
      expect(await db.usuario.count({ where: quedan })).toBe(0);
    });

    it('las cuentas se bloquean por su identificador, sin importar en qué orden se pidan', async () => {
      const [menor, mayor] = [estudiante, tutor].sort() as [string, string];
      const identidad = app.get(IdentidadService, { strict: false });

      await enCarrera(
        db,
        (tx) => identidad.bloquear(tx, [menor]),
        (tx) => identidad.bloquear(tx, [mayor, menor]),
        // Falla si la que espera ya tiene la otra: dos operaciones así se bloquearían entre ellas.
        (tx) => tx.$queryRaw`SELECT id FROM "Usuario" WHERE id = ${mayor}::uuid FOR UPDATE NOWAIT`,
      );
    });

    it('casos 158 y 166: con el mismo código, elegir o no un tutor no las bloquea entre ellas', async () => {
      vi.mocked(codigos.generar).mockReset();
      const repetido = await codigoLibre();
      vi.mocked(codigos.generar).mockReturnValueOnce(repetido).mockReturnValueOnce(repetido);
      const identidad = app.get(IdentidadService, { strict: false });
      const crear = (base: PrismaService, tutorId?: string) =>
        new GruposService(base, identidad).crearEstudiante(
          {
            nombre: NOMBRE,
            edad: 47,
            autorizacion: { confirmada: true, version: AUTORIZACION_DATOS.version },
            tutorId,
          },
          sesionDe(administrador, 'ADMINISTRADOR'),
        );
      let conTutor: { id: string; codigo: string } | undefined;

      // La primera ya bloqueó las cuentas cuando empieza la segunda, y después guarda el mismo código.
      const sinTutor = await enCarrera(
        db,
        (tx) => identidad.bloquear(tx, [administrador, tutor]),
        (tx) => crear(soloLaPrimeraVezEn(db, tx)),
        async (tx) => void (conTutor = await crear(baseEn(tx), tutor)),
      );

      expect(conTutor!.codigo).toBe(repetido);
      expect(sinTutor.codigo).not.toBe(repetido);
      expect(await tutoresDe(conTutor!.id)).toEqual([tutor]);
      expect(await tutoresDe(sinTutor.id)).toEqual([]);
    });

    it('casos 168, 175 y 176: por la API, todo a la vez y sin interbloqueos', async () => {
      const otro = await guardarPersona(['TUTOR', 'ESTUDIANTE']);
      const tambienTutor = await guardarPersona(['TUTOR', 'ESTUDIANTE']);
      await vincular();

      const respuestas = await Promise.all([
        asignar(otro),
        pedirCodigo(deAdministrador),
        asignar(otro, tambienTutor),
        asignar(tambienTutor, otro),
        terminar(),
        pedirCodigo(deAdministrador),
        crearCon(otro),
        asignar(otro),
      ]);

      expect(respuestas.map((r) => r.statusCode)).toEqual([204, 200, 204, 204, 204, 200, 201, 204]);
      expect(await tutoresDe()).toEqual([otro]);
      const { codigoAccesoHash } = await cuentaDe();
      const entregados = [respuestas[1], respuestas[5]].map((r) => r!.json().codigo);
      expect(entregados.map((codigo) => codigos.huella(codigo))).toContain(codigoAccesoHash);
    });
  });

  describe('la lista de tutores', () => {
    it('trae los tutores activos, por nombre', async () => {
      const marca = randomUUID().slice(0, 8);
      const correo = `${marca}@ejemplo.test`;
      const conDosRoles = await guardarPersona(['ADMINISTRADOR', 'TUTOR'], {
        nombreOSeudonimo: `${marca} B`,
      });
      for (const letra of ['E', 'C', 'D'])
        await guardarPersona(['TUTOR'], { nombreOSeudonimo: `${marca} ${letra}` });
      const conCorreo = await guardarPersona(['TUTOR'], {
        nombreOSeudonimo: `${marca} A`,
        correo,
      });
      const pendiente = await guardarPersona(['TUTOR'], { estadoCuenta: 'PENDIENTE_APROBACION' });
      const suprimida = await guardarPersona(['TUTOR'], {
        estadoCuenta: 'ELIMINADA_O_ANONIMIZADA',
      });

      const r = await pedir('GET', '/v1/tutores', deAdministrador);

      expect(r.statusCode).toBe(200);
      const tutores: { id: string; nombre: string }[] = r.json();
      const creados = tutores.filter(({ nombre }) => nombre.startsWith(marca));
      expect(creados.map(({ nombre }) => nombre.at(-1)).join('')).toBe('ABCDE');
      expect(creados.slice(0, 2)).toEqual([
        { id: conCorreo, nombre: `${marca} A`, correo },
        { id: conDosRoles, nombre: `${marca} B`, correo: null },
      ]);
      const ids = tutores.map(({ id }) => id);
      expect(ids).toContain(tutor);
      for (const id of [administrador, estudiante, pendiente, suprimida])
        expect(ids).not.toContain(id);
    });

    it('caso 180: un tutor no la ve ni crea cuentas de prueba', async () => {
      const respuestas = [await pedir('GET', '/v1/tutores', deTutor), await crearDePrueba(deTutor)];

      expect(respuestas.map((r) => r.statusCode)).toEqual([403, 403]);
      expect(await db.usuario.count({ where: { creadoPorId: tutor } })).toBe(0);
    });
  });

  describe('la cuenta de prueba', () => {
    it('caso 177: queda activa, con la marca, y sin autorización, código ni vínculo', async () => {
      const antes = Date.now();

      const r = await crearDePrueba();

      expect(r.statusCode).toBe(201);
      expect(r.json()).toEqual({ id: expect.any(String), nombre: NOMBRE });
      const cuenta = await cuentaDe(r.json().id);
      expect(cuenta).toMatchObject({
        nombreOSeudonimo: NOMBRE,
        correo: null,
        contrasenaHash: null,
        codigoAccesoHash: null,
        estadoCuenta: 'ACTIVA',
        edadDeclarada: null,
        esMenorEdad: false,
        esAutoregistro: false,
        esCuentaPrueba: true,
        seudonimoInvestigacion: null,
        creadoPorId: administrador,
        roles: [{ rol: { nombre: 'estudiante' }, asignadoPorId: administrador }],
        autorizaciones: [],
        preferencia: {
          modoNarracion: null,
          modoEscritura: 'FORMACION',
          orientacionBotones: 'PIZARRA',
          tiempoCierreS: 3,
          anunciarPunto: true,
          altoContraste: false,
          escalaTexto: 100,
          celdaAmpliable: false,
          mostrarLetraTinta: false,
        },
        vinculosComoEstudiante: [],
        sesionesAcceso: [],
      });
      for (const fecha of [
        cuenta.fechaRegistro,
        cuenta.roles[0]!.fechaAsignacion,
        cuenta.preferencia!.actualizadoEn,
      ]) {
        expect(fecha.getTime()).toBeGreaterThanOrEqual(antes);
        expect(fecha.getTime()).toBeLessThanOrEqual(Date.now());
      }
      const vista = (await pedir('GET', ESTUDIANTES, deAdministrador))
        .json()
        .find(({ id }: { id: string }) => id === r.json().id);
      expect(vista).toMatchObject({ esCuentaDePrueba: true, tutores: [] });
      expect(await lista()).toEqual([]);
    });

    it('caso 178: en producción, con el texto ficticio, también se crea', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      const base = new PrismaService({
        urlBaseDeDatos: inject('urlBaseDePruebasApi'),
      } as Configuracion);
      const produccion = await crearApp({ base, registro });
      vi.unstubAllEnvs();
      try {
        expect(AUTORIZACION_DATOS.esFicticia).toBe(true);

        const r = await crearDePrueba(deAdministrador, produccion);

        expect(r.statusCode).toBe(201);
        expect(await cuentaDe(r.json().id)).toMatchObject({ esCuentaPrueba: true });
      } finally {
        await produccion.close();
      }
    });

    it('caso 179: no lleva tutor ni código, y ninguna operación cambia la marca', async () => {
      const { id } = (await crearDePrueba()).json();
      const antes = await cuentaDe(id);

      const rechazadas = [
        await asignar(tutor, id),
        // También con un tutor que no sirve: el motivo es la cuenta.
        await asignar(randomUUID(), id),
        await pedirCodigo(deAdministrador, id),
      ];
      expect((await terminar(deAdministrador, tutor, id)).statusCode).toBe(204);

      for (const r of rechazadas) {
        expect(r.statusCode).toBe(409);
        expect(r.json().detail).toBe(ES_DE_PRUEBA);
      }
      expect(await cuentaDe(id)).toEqual(antes);
    });

    it('caso 179: una cuenta real tampoco recibe la marca', async () => {
      await asignar();
      await pedirCodigo();
      await terminar();

      expect((await cuentaDe()).esCuentaPrueba).toBe(false);
    });
  });
});
