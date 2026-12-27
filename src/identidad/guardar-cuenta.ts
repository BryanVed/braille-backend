import type { Prisma } from '../generated/prisma/client.js';

const MAXIMO_NOMBRE = 100;

export interface CuentaPorGuardar {
  nombre: string;
  /** Ya normalizado. */
  correo: string;
  /** Sin ella, la persona crea su contraseña con un enlace. */
  contrasenaHash?: string;
  rolId: number;
  versionAutorizacion: string;
  /** Quién crea la cuenta, asigna el rol y registra la autorización. Nadie en el primer administrador. */
  administradorId?: string;
}

/** Lo que hay que corregir en un nombre sin espacios alrededor. */
export function faltasDeNombre(nombre: string, siFalta = 'Escriba su nombre.'): string[] {
  if (!nombre) return [siFalta];
  return [...nombre].length > MAXIMO_NOMBRE ? [`Use ${MAXIMO_NOMBRE} caracteres como máximo.`] : [];
}

/**
 * Guarda una cuenta activa de tutor o administrador, con su rol y la autorización de datos que dio la
 * persona (RN-11, RN-14). Devuelve su identificador. No comprueba quién la pide ni si el correo está en uso.
 */
export async function guardarCuenta(
  tx: Prisma.TransactionClient,
  { nombre, correo, contrasenaHash, rolId, versionAutorizacion, administradorId }: CuentaPorGuardar,
  ahora: Date,
): Promise<string> {
  const { id } = await tx.usuario.create({
    data: {
      nombreOSeudonimo: nombre,
      correo,
      contrasenaHash,
      esMenorEdad: false,
      estadoCuenta: 'ACTIVA',
      creadoPorId: administradorId,
      fechaRegistro: ahora,
      roles: { create: { rolId, fechaAsignacion: ahora, asignadoPorId: administradorId } },
      autorizaciones: {
        create: {
          tipo: 'TRATAMIENTO_DATOS',
          otorgadoPor: 'TITULAR',
          versionFormato: versionAutorizacion,
          fechaOtorgamiento: ahora,
          registradoPorId: administradorId,
        },
      },
    },
    select: { id: true },
  });
  return id;
}
