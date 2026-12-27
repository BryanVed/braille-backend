import { createHmac, randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { esDatoRepetido } from '../comun/dato-repetido.js';
import { CONFIGURACION, type Configuracion } from '../config/configuracion.js';

const CIFRAS = 6;
const INTENTOS = 5;

/** Un código que todavía no es de nadie. El texto solo va en la respuesta que lo crea. */
export interface CodigoNuevo {
  texto: string;
  huella: string;
}

/** El código que salió es el que la cuenta ya tenía: el índice único no lo rechaza. */
export class CodigoSinCambio extends Error {}

/** Códigos de acceso de los estudiantes (RN-06, ADR-0024). Es interno de `identidad`. */
@Injectable()
export class CodigosService {
  constructor(@Inject(CONFIGURACION) private readonly configuracion: Configuracion) {}

  /** Es un texto: un número perdería los ceros iniciales. */
  generar(): string {
    return String(randomInt(0, 10 ** CIFRAS)).padStart(CIFRAS, '0');
  }

  /** Lleva el secreto del servidor: sin él, el millón de códigos se deduce enseguida. */
  huella(codigo: string): string {
    return createHmac('sha256', this.configuracion.secretoCodigos).update(codigo).digest('hex');
  }

  /**
   * Hace el trabajo con un código nuevo. Si el índice único dice que ya es de otra cuenta, o es el que la
   * cuenta tenía, lo repite con otro. El trabajo debe abrir su propia transacción: PostgreSQL aborta la que
   * recibe el rechazo.
   */
  async conCodigoNuevo<T>(trabajo: (codigo: CodigoNuevo) => Promise<T>): Promise<T> {
    for (let intento = 1; ; intento++) {
      const texto = this.generar();
      try {
        return await trabajo({ texto, huella: this.huella(texto) });
      } catch (error) {
        const pideOtro =
          error instanceof CodigoSinCambio || esDatoRepetido(error, 'uq_usuario_codigo_acceso');
        if (!pideOtro || intento === INTENTOS) throw error;
      }
    }
  }
}
