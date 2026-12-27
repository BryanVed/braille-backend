import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { inject } from 'vitest';
import { ROLES } from '../../src/carga-inicial/catalogo.js';
import type { NombreRol } from '../../src/comun/roles.js';
import type { Configuracion } from '../../src/config/configuracion.js';
import { ContenidosService } from '../../src/contenidos/contenidos.service.js';
import type { Prisma } from '../../src/generated/prisma/client.js';
import { GruposDeTutorService } from '../../src/grupos/grupos-de-tutor.service.js';
import { GruposService } from '../../src/grupos/grupos.service.js';
import { IdentidadService } from '../../src/identidad/identidad.service.js';
import { SesionesService } from '../../src/identidad/sesiones.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { crearApp } from '../soporte/crear-app.js';
import { baseEn, enCarrera } from './soporte/carrera.js';
import { sinGuardar } from './soporte/casos.js';

// Los grupos de un tutor sobre `braille_pruebas_api`. Guarda filas: cada prueba crea sus personas. Los datos
// inválidos se prueban en `test/grupos.e2e-spec.ts`, y el índice del nombre, en `contenidos.bd-spec.ts`.
const GRUPOS = '/v1/grupos';
const NOMBRE = 'Grupo Ficticio';
const REPETIDO = 'Ya tiene un grupo con ese nombre. Escriba otro.';
const DIA = 24 * 60 * 60_000;
type Tx = Prisma.TransactionClient;

describe('Grupos de un tutor con PostgreSQL (RF-31, RF-29, RN-21, RN-22)', () => {
  let app: NestFastifyApplication;
  let db: PrismaService;
  const registro: string[] = [];
  /** Datos que ninguna prueba puede dejar en el registro. */
  const secretos = new Set<string>();
  let tutor: string;
  let otroTutor: string;
  let deTutor: string;
  let deOtroTutor: string;

  beforeAll(async () => {
    db = new PrismaService({ urlBaseDeDatos: inject('urlBaseDePruebasApi') } as Configuracion);
    app = await crearApp({ base: db, registro });
  });
  afterAll(() => app?.close());
  beforeEach(async () => {
    registro.length = 0;
    secretos.clear();
    secretos.add(NOMBRE);
    tutor = await guardarPersona('TUTOR');
    otroTutor = await guardarPersona('TUTOR');
    deTutor = await abrirSesion(tutor);
    deOtroTutor = await abrirSesion(otroTutor);
  });
  afterEach(() => {
    // Caso 205.
    for (const dato of secretos) expect(registro.join('\n')).not.toContain(dato);
  });

  async function guardarPersona(...roles: NombreRol[]): Promise<string> {
    const ahora = new Date();
    const { id } = await db.usuario.create({
      data: {
        nombreOSeudonimo: 'Ana',
        esMenorEdad: false,
        estadoCuenta: 'ACTIVA',
        fechaRegistro: ahora,
        roles: {
          create: roles.map((rol) => ({
            rolId: ROLES.find((r) => r.nombre === rol.toLowerCase())!.id,
            fechaAsignacion: ahora,
          })),
        },
      },
    });
    return id;
  }
  async function abrirSesion(usuarioId: string): Promise<string> {
    const sesiones = app.get(SesionesService, { strict: false });
    const token = (await sesiones.abrir(db, { usuarioId, medio: 'CONTRASENA' }))!;
    secretos.add(token);
    return token;
  }

  const pedir = (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    token: string,
    payload?: object,
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method,
      url,
      payload,
      headers: { cookie: `__Host-sesion_acceso=${token}`, ...headers },
    });
  const crear = (nombre = NOMBRE, token = deTutor) => pedir('POST', GRUPOS, token, { nombre });
  const renombrar = (id: string, nombre: string, token = deTutor) =>
    pedir('PATCH', `${GRUPOS}/${id}`, token, { nombre });
  async function lista(token = deTutor): Promise<{ id: string; nombre: string }[]> {
    const r = await pedir('GET', GRUPOS, token);
    expect(r.statusCode).toBe(200);
    return r.json();
  }
  async function crearCon(nombre: string, token = deTutor): Promise<string> {
    const r = await crear(nombre, token);
    expect(r.statusCode).toBe(201);
    return r.json().id;
  }
  const grupoDe = (id: string) =>
    db.grupo.findUniqueOrThrow({ where: { id }, include: { metodologia: true, miembros: true } });
  const nombresDe = async (tutorId = tutor) =>
    (await db.grupo.findMany({ where: { tutorId }, orderBy: { fechaCreacion: 'asc' } })).map(
      ({ nombre }) => nombre,
    );

  describe('crear', () => {
    it('caso 192: queda a nombre del tutor, vacío y con la metodología predeterminada', async () => {
      const antes = Date.now();

      const r = await crear(` ${NOMBRE}\u00A0`);

      expect(r.statusCode).toBe(201);
      const { id } = r.json();
      expect(r.json()).toEqual({ id: expect.any(String), nombre: NOMBRE });
      const grupo = await grupoDe(id);
      expect(grupo).toMatchObject({
        nombre: NOMBRE,
        tutorId: tutor,
        metodologia: { nombre: 'Series', esPredeterminada: true },
        miembros: [],
      });
      expect(grupo.fechaCreacion.getTime()).toBeGreaterThanOrEqual(antes);
      expect(grupo.fechaCreacion.getTime()).toBeLessThanOrEqual(Date.now());
    });

    it('casos 192 y 195: admite varios grupos y nombres de 1 y de 100 caracteres', async () => {
      const nombres = ['A', 'ñ'.repeat(100)];
      for (const nombre of nombres) await crearCon(nombre);

      expect(await nombresDe()).toEqual(nombres);
    });

    it('caso 194: sin la metodología predeterminada falla y no crea nada', async () => {
      await sinGuardar(db, async (tx) => {
        await tx.metodologia.updateMany({ data: { esPredeterminada: false } });

        await expect(gruposEn(tx).crear({ nombre: NOMBRE }, tutor)).rejects.toMatchObject({
          code: 'P2025',
        });
        expect(await tx.grupo.count({ where: { tutorId: tutor } })).toBe(0);
      });
    });

    it('casos 196 y 196a: con el mismo nombre responde 409 y no crea nada', async () => {
      await crearCon('Niñez  Á');

      for (const nombre of ['Niñez  Á', ' NIÑEZ á ', 'Nin\u0303ez A\u0301', 'niñez\u00A0 á']) {
        const r = await crear(nombre);

        expect(r.statusCode).toBe(409);
        expect(r.json()).toEqual({
          type: 'about:blank',
          title: 'Conflicto',
          status: 409,
          detail: REPETIDO,
          instance: GRUPOS,
        });
      }
      // Se guarda como se escribió.
      expect(await nombresDe()).toEqual(['Niñez  Á']);
    });

    it('caso 196a: las tildes y la ñ distinguen', async () => {
      const nombres = ['Miércoles', 'Miercoles', 'Ano', 'Año'];
      for (const nombre of nombres) await crearCon(nombre);

      expect(await nombresDe()).toEqual(nombres);
    });

    it('caso 198: otro tutor puede usar el mismo nombre', async () => {
      await crearCon(NOMBRE);
      await crearCon(NOMBRE, deOtroTutor);

      expect(await nombresDe()).toEqual([NOMBRE]);
      expect(await nombresDe(otroTutor)).toEqual([NOMBRE]);
    });
  });

  describe('la lista', () => {
    it('caso 199: trae solo los suyos, por nombre', async () => {
      const b = await crearCon('Grupo B');
      const a = await crearCon('Grupo A');
      await crearCon('Grupo ajeno', deOtroTutor);

      expect(await lista()).toEqual([
        { id: a, nombre: 'Grupo A' },
        { id: b, nombre: 'Grupo B' },
      ]);
    });

    it('caso 199: puede estar vacía', async () => {
      expect(await lista()).toEqual([]);
    });

    it.each(['la lista', 'un grupo'])(
      'caso 203: %s desde otro sitio responde igual y no extiende la sesión',
      async (cual) => {
        const url = cual === 'la lista' ? GRUPOS : `${GRUPOS}/${await crearCon(NOMBRE)}`;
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
          (await db.sesionAcceso.findFirstOrThrow({ where: { usuarioId: tutor } }))
            .ultimaActividadEn;

        const ajena = await pedir('GET', url, deTutor, undefined, {
          origin: 'http://ajeno.test',
          'sec-fetch-site': 'cross-site',
        });

        expect(ajena.statusCode).toBe(200);
        expect(ajena.headers['access-control-allow-origin']).not.toBe('http://ajeno.test');
        expect(await actividad()).toEqual(entrada);
        expect((await pedir('GET', url, deTutor)).json()).toEqual(ajena.json());
        expect((await actividad()).getTime()).toBeGreaterThan(entrada.getTime());
      },
    );
  });

  describe('cambiar el nombre', () => {
    it('caso 200: cambia solo el nombre', async () => {
      const id = await crearCon('Grupo A');
      const usuarioId = await guardarPersona('ESTUDIANTE');
      await db.miembroGrupo.create({
        data: { grupoId: id, usuarioId, fechaIngreso: new Date(0) },
      });
      const antes = await grupoDe(id);

      const r = await renombrar(id, ` ${NOMBRE} `);

      expect(r.statusCode).toBe(204);
      expect(r.body).toBe('');
      expect(await grupoDe(id)).toEqual({ ...antes, nombre: NOMBRE });
    });

    it('caso 200: admite el mismo nombre y cambiar solo las mayúsculas', async () => {
      const id = await crearCon('Grupo A');

      for (const nombre of ['Grupo A', 'GRUPO a']) {
        expect((await renombrar(id, nombre)).statusCode).toBe(204);
        expect(await nombresDe()).toEqual([nombre]);
      }
    });

    it('caso 200: con el nombre de otro grupo suyo responde 409 y conserva el que tenía', async () => {
      await crearCon('Grupo A');
      const id = await crearCon('Grupo B');

      const r = await renombrar(id, 'grupo  a');

      expect(r.statusCode).toBe(409);
      expect(r.json().detail).toBe(REPETIDO);
      expect(await nombresDe()).toEqual(['Grupo A', 'Grupo B']);
    });

    it('caso 200: el identificador puede llegar en mayúsculas', async () => {
      const id = await crearCon('Grupo A');

      expect((await renombrar(id.toUpperCase(), NOMBRE)).statusCode).toBe(204);
      expect(await nombresDe()).toEqual([NOMBRE]);
    });
  });

  describe('el grupo de otro tutor', () => {
    const noEncontrado = (ruta: string) => ({
      type: 'about:blank',
      title: 'Recurso no encontrado',
      status: 404,
      detail: 'No encontramos ese grupo. Vuelva a la lista de grupos y elíjalo otra vez.',
      instance: `${GRUPOS}/${ruta}`,
    });

    it.each<[string, NombreRol[]]>([
      ['caso 202: un tutor', ['TUTOR']],
      ['caso 202a: quien es tutor y administrador', ['TUTOR', 'ADMINISTRADOR']],
    ])('%s recibe el mismo 404 si es ajeno y si no existe', async (_caso, roles) => {
      const token = await abrirSesion(await guardarPersona(...roles));
      await crearCon(NOMBRE, token);
      const ajeno = await crearCon('Grupo ajeno', deOtroTutor);
      const estudianteId = await guardarPersona('ESTUDIANTE');
      await db.miembroGrupo.create({
        data: { grupoId: ajeno, usuarioId: estudianteId, fechaIngreso: new Date(0) },
      });
      const antes = await grupoDe(ajeno);

      for (const id of [ajeno, randomUUID()]) {
        const respuestas = [
          // Con un nombre que ya usa tampoco responde 409: revelaría que el grupo existe.
          [id, await renombrar(id, 'Otro nombre', token)],
          [id, await renombrar(id, NOMBRE, token)],
          [id, await pedir('GET', `${GRUPOS}/${id}`, token)],
          [
            `${id}/estudiantes`,
            await pedir('POST', `${GRUPOS}/${id}/estudiantes`, token, { estudianteId }),
          ],
          [
            `${id}/estudiantes/${estudianteId}`,
            await pedir('DELETE', `${GRUPOS}/${id}/estudiantes/${estudianteId}`, token),
          ],
        ] as const;
        for (const [ruta, r] of respuestas) {
          expect(r.statusCode).toBe(404);
          expect(r.json()).toEqual(noEncontrado(ruta));
        }
      }
      expect(await grupoDe(ajeno)).toEqual(antes);
      expect(await nombresDe(otroTutor)).toEqual(['Grupo ajeno']);
    });

    it('caso 204: quien es tutor y administrador crea los suyos y ve solo esos', async () => {
      const persona = await guardarPersona('TUTOR', 'ADMINISTRADOR');
      const token = await abrirSesion(persona);
      await crearCon('Grupo ajeno', deOtroTutor);

      const id = await crearCon(NOMBRE, token);

      expect(await lista(token)).toEqual([{ id, nombre: NOMBRE }]);
      expect((await grupoDe(id)).tutorId).toBe(persona);
    });
  });

  const gruposEn = (tx: Tx) => {
    const base = baseEn(tx);
    const identidad = app.get(IdentidadService, { strict: false });
    const estudiantes = new GruposService(base, identidad);
    return new GruposDeTutorService(base, new ContenidosService(base), identidad, estudiantes);
  };

  describe('carreras: decide el índice único', () => {
    const crearEn = (nombre: string) => (tx: Tx) => gruposEn(tx).crear({ nombre }, tutor);
    const renombrarEn = (id: string, nombre: string) => (tx: Tx) =>
      gruposEn(tx).renombrar(id, { nombre }, tutor);
    const conflicto = { status: 409, message: REPETIDO };

    it('caso 197: de dos grupos creados a la vez con el mismo nombre, queda uno', async () => {
      const segunda = enCarrera(db, crearEn('Grupo A'), crearEn('GRUPO  a'));

      await expect(segunda).rejects.toMatchObject(conflicto);
      expect(await nombresDe()).toEqual(['Grupo A']);
    });

    it('caso 197: por la API, de cinco creaciones simultáneas vale una', async () => {
      const respuestas = await Promise.all(Array.from({ length: 5 }, () => crear()));

      expect(respuestas.map((r) => r.statusCode).sort()).toEqual([201, 409, 409, 409, 409]);
      expect(await nombresDe()).toEqual([NOMBRE]);
    });

    it('caso 201: crear y renombrar hacia el mismo nombre, en los dos órdenes', async () => {
      const id = await crearCon('Grupo A');

      await expect(
        enCarrera(db, crearEn('Grupo B'), renombrarEn(id, 'Grupo B')),
      ).rejects.toMatchObject(conflicto);
      expect(await nombresDe()).toEqual(['Grupo A', 'Grupo B']);

      await expect(
        enCarrera(db, renombrarEn(id, 'Grupo C'), crearEn('Grupo C')),
      ).rejects.toMatchObject(conflicto);
      expect(await nombresDe()).toEqual(['Grupo C', 'Grupo B']);
    });

    it('caso 201a: dos cambios hacia el mismo nombre, y el segundo conserva el suyo', async () => {
      const a = await crearCon('Grupo A');
      const b = await crearCon('Grupo B');

      await expect(
        enCarrera(db, renombrarEn(a, 'Grupo C'), renombrarEn(b, 'grupo c')),
      ).rejects.toMatchObject(conflicto);

      expect(await nombresDe()).toEqual(['Grupo C', 'Grupo B']);
    });
  });
});
