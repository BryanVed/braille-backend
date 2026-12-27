import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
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
export class CorreoService implements OnModuleDestroy {
  /** Si es falso, quien necesite enviar un correo debe responder 503 antes de cambiar algo. */
  readonly disponible: boolean;
  private readonly registro = new Logger('Correo');
  private readonly enCurso = new Set<Promise<void>>();

  constructor(@Inject(CONFIGURACION) { entorno }: Configuracion) {
    this.disponible = entorno !== 'production';
  }

  /** Al apagar la API, termina los envíos en curso antes de cerrar la conexión con la base. */
  async onModuleDestroy(): Promise<void> {
    await this.terminarEnvios();
  }

  async enviar({ para, asunto, texto }: Correo): Promise<void> {
    if (!this.disponible) throw new Error('No hay un servicio de correo');
    // Sin el registro de Nest: ahí nunca va un dato personal ni un secreto.
    console.log(`\n--- Correo simulado ---\nPara: ${para}\nAsunto: ${asunto}\n\n${texto}\n---\n`);
  }

  /** Deja un envío en curso, para que la respuesta no lo espere. Si falla, el registro solo dice `aviso`. */
  enviarAparte(trabajo: Promise<void>, aviso: string): void {
    const envio = trabajo
      // Sin el detalle: el error puede traer el correo o el enlace.
      .catch(() => this.registro.error(aviso))
      .finally(() => this.enCurso.delete(envio));
    this.enCurso.add(envio);
  }

  /** Espera los envíos en curso y los que lleguen mientras espera. Nunca falla. */
  async terminarEnvios(): Promise<void> {
    while (this.enCurso.size > 0) await Promise.all(this.enCurso);
  }
}
