import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AUTORIZACION_DATOS, type AutorizacionDatos } from './autorizacion-datos.js';
import {
  crearHuella,
  faltasDeContrasena,
  faltasDeCorreo,
  normalizarContrasena,
  normalizarCorreo,
} from './credenciales.js';
import { Cancelado, type Terminal } from './terminal.js';

export interface DatosDelAdministrador {
  nombre: string;
  correo: string;
  contrasenaHash: string;
  versionAutorizacion: string;
}

export interface Opciones {
  db: PrismaService;
  terminal: Pick<Terminal, 'esInteractiva' | 'decir' | 'preguntar' | 'preguntarSinMostrar'>;
  enProduccion?: boolean;
  autorizacion?: AutorizacionDatos;
}

const ROL = 'administrador';

const IMPEDIMENTOS = {
  'ya-existe': 'Ya existe un administrador. No se cambió nada.',
  'sin-roles':
    'Faltan los roles en la base de datos. Ejecute «pnpm db:cargar» y repita este comando.',
  'correo-en-uso':
    'Ese correo ya es de otra cuenta. No se cambió nada. Repita este comando con otro correo.',
};
type Impedimento = keyof typeof IMPEDIMENTOS;

/**
 * Conversación del comando que crea el primer administrador (ADR-0021, sección 10). Devuelve si creó la
 * cuenta. Ningún mensaje repite la contraseña, el correo ni el detalle de un error.
 */
export async function crearPrimerAdministrador(opciones: Opciones): Promise<boolean> {
  const { db, terminal, autorizacion = AUTORIZACION_DATOS } = opciones;
  try {
    const motivo = motivoParaNoEmpezar(opciones) ?? textoDe(await buscarImpedimento(db));
    if (motivo) {
      terminal.decir(motivo);
      return false;
    }

    const datos = await pedirDatos(terminal);
    if (!(await aceptaAutorizacion(terminal, autorizacion))) {
      terminal.decir('No se creó la cuenta: hace falta aceptar la autorización.');
      return false;
    }

    const { contrasena, ...cuenta } = datos;
    const contrasenaHash = await crearHuella(contrasena);
    const versionAutorizacion = autorizacion.version;
    const impedimento = await db.$transaction(
      (tx) => guardarAdministrador(tx, { ...cuenta, contrasenaHash, versionAutorizacion }),
      { isolationLevel: 'ReadCommitted' },
    );
    terminal.decir(textoDe(impedimento) ?? 'La cuenta del administrador quedó creada.');
    return !impedimento;
  } catch (error) {
    if (error instanceof Cancelado) {
      terminal.decir('Se canceló. No se creó ninguna cuenta.');
      return false;
    }
    // El mensaje de Prisma puede traer el correo: solo se muestra el código.
    const codigo = String((error as { code?: unknown }).code ?? 'sin código');
    terminal.decir(
      'No se creó la cuenta, por un error con la base de datos. Revise que esté encendida y con ' +
        `las migraciones aplicadas, y repita este comando. Código del error: ${codigo}.`,
    );
    return false;
  }
}

/** Guarda la cuenta, el rol y la autorización, o dice qué lo impide sin cambiar nada. */
export async function guardarAdministrador(
  tx: Prisma.TransactionClient,
  { nombre, correo, contrasenaHash, versionAutorizacion }: DatosDelAdministrador,
): Promise<Impedimento | undefined> {
  // Dos ejecuciones simultáneas pasan de a una. La búsqueda va después, en otra sentencia: así ve lo
  // que confirmó la primera.
  const [rol] = await tx.$queryRaw<{ id: number }[]>`
    SELECT id FROM "Rol" WHERE nombre = ${ROL} FOR UPDATE`;
  const impedimento = await buscarImpedimento(tx);
  if (impedimento || !rol) return impedimento ?? 'sin-roles';
  if (await tx.usuario.findUnique({ where: { correo }, select: { id: true } }))
    return 'correo-en-uso';

  const ahora = new Date();
  await tx.usuario.create({
    data: {
      nombreOSeudonimo: nombre,
      correo,
      contrasenaHash,
      esMenorEdad: false,
      estadoCuenta: 'ACTIVA',
      fechaRegistro: ahora,
      roles: { create: { rolId: rol.id, fechaAsignacion: ahora } },
      autorizaciones: {
        create: {
          tipo: 'TRATAMIENTO_DATOS',
          otorgadoPor: 'TITULAR',
          versionFormato: versionAutorizacion,
          fechaOtorgamiento: ahora,
        },
      },
    },
  });
  return undefined;
}

async function buscarImpedimento(db: Prisma.TransactionClient): Promise<Impedimento | undefined> {
  const rol = await db.rol.findUnique({
    where: { nombre: ROL },
    select: { usuarios: { select: { usuarioId: true }, take: 1 } },
  });
  if (!rol) return 'sin-roles';
  return rol.usuarios.length > 0 ? 'ya-existe' : undefined;
}

const textoDe = (impedimento: Impedimento | undefined): string | undefined =>
  impedimento && IMPEDIMENTOS[impedimento];

function motivoParaNoEmpezar({
  terminal,
  enProduccion = false,
  autorizacion = AUTORIZACION_DATOS,
}: Opciones): string | undefined {
  if (!terminal.esInteractiva)
    return 'Este comando pide los datos en una terminal. Ejecútelo directamente en ella.';
  if (enProduccion && autorizacion.esFicticia)
    return (
      'El texto de la autorización de datos todavía es ficticio y no sirve en producción. El ' +
      'equipo debe reemplazarlo en «src/identidad/autorizacion-datos.ts».'
    );
  return undefined;
}

async function pedirDatos(terminal: Opciones['terminal']) {
  /** Repite la pregunta hasta que el dato sirva. */
  const pedir = async (
    preguntar: () => Promise<string>,
    faltasDe: (dato: string) => string[],
  ): Promise<string> => {
    for (;;) {
      const dato = await preguntar();
      const faltas = faltasDe(dato);
      if (faltas.length === 0) return dato;
      terminal.decir(faltas.join(' '));
    }
  };

  terminal.decir('Va a crear la cuenta del primer administrador. Para cancelar, pulse Ctrl+C.');
  const nombre = await pedir(
    async () => (await terminal.preguntar('Nombre: ')).trim(),
    faltasDeNombre,
  );
  const correo = await pedir(
    async () => normalizarCorreo(await terminal.preguntar('Correo: ')),
    faltasDeCorreo,
  );

  terminal.decir(
    'La contraseña necesita al menos 8 caracteres, una mayúscula y un símbolo. Al escribirla o ' +
      'pegarla, no se verá ni se anunciará.',
  );
  for (;;) {
    const contrasena = await pedir(
      () => terminal.preguntarSinMostrar('Contraseña: '),
      faltasDeContrasena,
    );
    const repetida = await terminal.preguntarSinMostrar('Repita la contraseña: ');
    if (normalizarContrasena(contrasena) === normalizarContrasena(repetida))
      return { nombre, correo, contrasena };
    terminal.decir('Las dos contraseñas no coinciden. Escríbalas otra vez.');
  }
}

function faltasDeNombre(nombre: string): string[] {
  if (!nombre) return ['Escriba su nombre.'];
  return [...nombre].length > 100 ? ['Use 100 caracteres como máximo.'] : [];
}

async function aceptaAutorizacion(
  terminal: Opciones['terminal'],
  { texto, version }: AutorizacionDatos,
): Promise<boolean> {
  terminal.decir(`Autorización de tratamiento de datos personales. Versión: ${version}.\n${texto}`);
  const respuesta = await terminal.preguntar('Si está de acuerdo, escriba «acepto»: ');
  return respuesta.trim().toLowerCase() === 'acepto';
}
