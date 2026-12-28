import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { esDatoRepetido } from '../comun/dato-repetido.js';

const CIFRAS = 8;
const INTENTOS = 5;

/**
 * Códigos como `4827-1536`, que se anotan junto al video de la sesión (RF-39a). Salen al azar, de ningún dato
 * del estudiante, y no dan acceso a nada.
 */
@Injectable()
export class CodigosDeSesion {
  generar(): string {
    const cifras = String(randomInt(0, 10 ** CIFRAS)).padStart(CIFRAS, '0');
    return `${cifras.slice(0, 4)}-${cifras.slice(4)}`;
  }

  /** Si el índice único dice que el código ya existe, repite el trabajo completo, que abre otra transacción. */
  async conCodigoNuevo<T>(trabajo: (codigo: string) => Promise<T>): Promise<T> {
    for (let intento = 1; ; intento++) {
      try {
        return await trabajo(this.generar());
      } catch (error) {
        const repetido = esDatoRepetido(error, 'SesionPractica_codigo_sesion_key');
        if (!repetido || intento === INTENTOS) throw error;
      }
    }
  }
}
