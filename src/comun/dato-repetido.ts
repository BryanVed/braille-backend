import { Prisma } from '../generated/prisma/client.js';

/**
 * Reconoce el rechazo de un solo índice único, que también decide entre dos escrituras simultáneas.
 * Cualquier otro dato repetido es una falla de la API.
 */
export function esDatoRepetido(error: unknown, indice: string): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002')
    return false;
  const { driverAdapterError } = (error.meta ?? {}) as {
    driverAdapterError?: { cause?: { constraint?: { index?: string } } };
  };
  return driverAdapterError?.cause?.constraint?.index === indice;
}
