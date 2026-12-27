import type { Prisma } from '../generated/prisma/client.js';

const MAXIMO_NOMBRE = 100;

export interface CuentaPorGuardar {
  nombre: string;
  /** Ya normalizado. Un estudiante no lo tiene. */
  correo?: string;
  /** Sin ella, la persona crea su contraseña con un enlace. */
  contrasenaHash?: string;
  rolId: number;
  versionAutorizacion: string;
  /** Quién crea la cuenta, asigna el rol y registra la autorización. Nadie en el primer administrador. */
  creadorId?: string;
  /** Solo en la cuenta de un estudiante adulto, que recibe las preferencias iniciales (RN-04). */
  estudiante?: { edad: number; codigoHash: string };
}

/** Lo que hay que corregir en un nombre sin espacios alrededor. */
export function faltasDeNombre(nombre: string, siFalta = 'Escriba su nombre.'): string[] {
  if (!nombre) return [siFalta];
  return [...nombre].length > MAXIMO_NOMBRE ? [`Use ${MAXIMO_NOMBRE} caracteres como máximo.`] : [];
}

/**
 * Guarda la cuenta activa de una persona adulta, con su rol y la autorización de datos que dio ella misma
 * (RN-04, RN-11, RN-14). Devuelve su identificador. No comprueba quién la pide ni si el correo está en uso.
 */
export async function guardarCuenta(
  tx: Prisma.TransactionClient,
  {
    nombre,
    correo,
    contrasenaHash,
    rolId,
    versionAutorizacion,
    creadorId,
    estudiante,
  }: CuentaPorGuardar,
  ahora: Date,
): Promise<string> {
  const { id } = await tx.usuario.create({
    data: {
      nombreOSeudonimo: nombre,
      correo,
      contrasenaHash,
      codigoAccesoHash: estudiante?.codigoHash,
      edadDeclarada: estudiante?.edad,
      esMenorEdad: false,
      estadoCuenta: 'ACTIVA',
      creadoPorId: creadorId,
      fechaRegistro: ahora,
      roles: { create: { rolId, fechaAsignacion: ahora, asignadoPorId: creadorId } },
      autorizaciones: {
        create: {
          tipo: 'TRATAMIENTO_DATOS',
          otorgadoPor: 'TITULAR',
          versionFormato: versionAutorizacion,
          fechaOtorgamiento: ahora,
          registradoPorId: creadorId,
        },
      },
      preferencia: estudiante && { create: { actualizadoEn: ahora } },
    },
    select: { id: true },
  });
  return id;
}
