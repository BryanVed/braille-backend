import { Inject, Injectable } from '@nestjs/common';
import { CONFIGURACION, type Configuracion } from '../config/configuracion.js';

export interface Correo {
  para: string;
  asunto: string;
  texto: string;
}

/**
 * Único punto de envío de correos. Todavía no hay un servicio real: fuera de producción, el correo se
 * muestra en la terminal. En producción no, porque quien lea el registro podría tomar la cuenta (ADR-0021).
 */
@Injectable()
export class CorreoService {
  /** Si es falso, quien necesite enviar un correo debe responder 503 antes de cambiar algo. */
  readonly disponible: boolean;

  constructor(@Inject(CONFIGURACION) { entorno }: Configuracion) {
    this.disponible = entorno !== 'production';
  }

  async enviar({ para, asunto, texto }: Correo): Promise<void> {
    if (!this.disponible) throw new Error('No hay un servicio de correo');
    // Sin el registro de Nest: ahí nunca va un dato personal ni un secreto.
    console.log(`\n--- Correo simulado ---\nPara: ${para}\nAsunto: ${asunto}\n\n${texto}\n---\n`);
  }
}
