import { randomUUID } from 'node:crypto';
import { inject } from 'vitest';
import type { Configuracion } from '../../src/config/configuracion.js';
import { AUTORIZACION_DATOS } from '../../src/identidad/autorizacion-datos.js';
import { coincide } from '../../src/identidad/credenciales.js';
import {
  crearPrimerAdministrador,
  guardarAdministrador,
  type Opciones,
} from '../../src/identidad/primer-administrador.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { enCarrera } from './soporte/carrera.js';

// El comando sobre `braille_pruebas_comando`. Guarda filas. Como solo funciona sin administradores, cada
// prueba pasa antes a tutores los que dejaron las anteriores: así no borra nada y se puede repetir. Esa base
// solo tiene cuentas de un rol.
const CLAVE = 'Braille-2026';

describe('Primer administrador con PostgreSQL (RF-56, ADR-0021, sección 10)', () => {
  const abrir = (url: 'urlBaseDePruebasComando' | 'urlBaseDePruebas') =>
    new PrismaService({ urlBaseDeDatos: inject(url) } as Configuracion);
  const db = abrir('urlBaseDePruebasComando');
  const sinCatalogo = abrir('urlBaseDePruebas');
  afterAll(() => Promise.all([db.$disconnect(), sinCatalogo.$disconnect()]));

  let correo: string;
  beforeEach(async () => {
    correo = `${randomUUID()}@ejemplo.test`;
    const tutor = await db.rol.findUniqueOrThrow({ where: { nombre: 'tutor' } });
    await db.usuarioRol.updateMany({
      where: { rol: { nombre: 'administrador' } },
      data: { rolId: tutor.id },
    });
  });

  async function correr(escrito = correo, opciones: Partial<Opciones> = {}) {
    const respuestas = [' Ana Ficticia ', escrito, CLAVE, CLAVE, 'acepto'];
    const dicho: string[] = [];
    const responder = () => Promise.resolve(respuestas.shift() ?? '');
    const creada = await crearPrimerAdministrador({
      db,
      terminal: {
        esInteractiva: true,
        decir: (texto) => void dicho.push(texto),
        preguntar: responder,
        preguntarSinMostrar: responder,
      },
      ...opciones,
    });
    return { creada, dicho: dicho.join('\n'), sinUsar: respuestas.length };
  }

  const administradores = () =>
    db.usuario.findMany({
      where: { roles: { some: { rol: { nombre: 'administrador' } } } },
      include: { roles: true, autorizaciones: true },
    });

  it('crea la cuenta activa, el rol y la autorización', async () => {
    const antes = new Date();
    const r = await correr(`  ${correo.toUpperCase()} `);

    expect(r.creada).toBe(true);
    const [cuenta, ...otras] = await administradores();
    expect(otras).toEqual([]);
    expect(cuenta).toMatchObject({
      nombreOSeudonimo: 'Ana Ficticia',
      correo,
      estadoCuenta: 'ACTIVA',
      esMenorEdad: false,
      esAutoregistro: false,
      esCuentaPrueba: false,
      creadoPorId: null,
      codigoAccesoHash: null,
      roles: [{ asignadoPorId: null }],
      autorizaciones: [
        {
          tipo: 'TRATAMIENTO_DATOS',
          otorgadoPor: 'TITULAR',
          versionFormato: AUTORIZACION_DATOS.version,
          registradoPorId: null,
          fechaRetiro: null,
        },
      ],
    });
    expect(cuenta!.autorizaciones[0]!.fechaOtorgamiento.getTime()).toBeGreaterThanOrEqual(
      antes.getTime(),
    );
    expect(JSON.stringify(cuenta)).not.toContain(CLAVE);
    expect(await coincide(cuenta!.contrasenaHash!, CLAVE)).toBe(true);
  });

  it('si ya hay un administrador, se detiene antes de pedir datos y no cambia nada', async () => {
    await correr();
    const antes = await administradores();
    const r = await correr(`otra-${correo}`);

    expect(r).toEqual({
      creada: false,
      dicho: 'Ya existe un administrador. No se cambió nada.',
      sinUsar: 5,
    });
    expect(await administradores()).toEqual(antes);
  });

  it('dos ejecuciones simultáneas crean uno solo', async () => {
    const datos = (de: string) => ({
      nombre: 'Ana Ficticia',
      correo: de,
      contrasenaHash: 'huella-ficticia',
      versionAutorizacion: AUTORIZACION_DATOS.version,
    });

    const segunda = await enCarrera(
      db,
      (tx) => guardarAdministrador(tx, datos(correo)),
      (tx) => guardarAdministrador(tx, datos(`otra-${correo}`)),
    );

    expect(segunda).toBe('ya-existe');
    expect((await administradores()).map((a) => a.correo)).toEqual([correo]);
  });

  it('si el correo ya es de otra cuenta, no cambia nada', async () => {
    const otra = await db.usuario.create({
      data: {
        nombreOSeudonimo: 'Estudiante',
        correo,
        esMenorEdad: false,
        estadoCuenta: 'ACTIVA',
        fechaRegistro: new Date(),
      },
    });
    const r = await correr();

    expect(r.creada).toBe(false);
    expect(r.dicho).toContain(
      'Ese correo ya es de otra cuenta. No se cambió nada. Repita este comando con otro correo.',
    );
    expect(await administradores()).toEqual([]);
    expect(await db.usuario.findUnique({ where: { correo } })).toEqual(otra);
  });

  it('si los roles no están cargados, se detiene y dice qué ejecutar', async () => {
    const r = await correr(correo, { db: sinCatalogo });

    expect(r.creada).toBe(false);
    expect(r.dicho).toContain('pnpm db:cargar');
    expect(r.sinUsar).toBe(5);
  });

  it('si falla un paso, no queda nada a medias', async () => {
    // La versión admite 20 caracteres: falla la autorización, después de crear la cuenta.
    const autorizacion = { ...AUTORIZACION_DATOS, version: 'v'.repeat(21) };
    const r = await correr(correo, { autorizacion });

    expect(r.creada).toBe(false);
    expect(r.dicho).toContain('No se creó la cuenta');
    expect(r.dicho).not.toContain(correo);
    expect(await db.usuario.findUnique({ where: { correo } })).toBeNull();
  });
});
