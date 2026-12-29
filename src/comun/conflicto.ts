import { ConflictException } from '@nestjs/common';

/**
 * Los conflictos que el sitio trata distinto. Son parte del contrato: el sitio no compara el texto, que puede
 * cambiar.
 */
export const MOTIVOS_DE_CONFLICTO = [
  'ELEGIR_GRUPO',
  'PRACTICA_ABIERTA',
  'PRACTICA_TERMINADA',
] as const;
export type MotivoDeConflicto = (typeof MOTIVOS_DE_CONFLICTO)[number];

/** 409 que el sitio trata distinto. `FiltroProblemDetails` envía el `motivo`. */
export class ConflictoConMotivo extends ConflictException {
  constructor(
    readonly motivo: MotivoDeConflicto,
    mensaje: string,
  ) {
    super(mensaje);
  }
}
