import { HttpException, HttpStatus } from '@nestjs/common';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { responderError } from './problem-details.filter.js';

/** Fastify rechaza estas peticiones antes de llegar a una operación, con un texto en inglés. */
const DETALLES: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'No se pudieron leer los datos enviados. Intente de nuevo.',
  [HttpStatus.PAYLOAD_TOO_LARGE]:
    'Los datos enviados superan el tamaño permitido. Envíe menos contenido.',
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE]:
    'Los datos se enviaron en un formato que no se admite. Intente de nuevo.',
};

/** Fastify con los errores propios en español. Lo usan main.ts, las pruebas y la exportación. */
export class AdaptadorFastify extends FastifyAdapter {
  constructor() {
    super({
      // Una dirección mal codificada o muy larga no llega a Nest ni a su filtro, y el texto de
      // Fastify la repite completa, con la consulta.
      frameworkErrors: (
        error: FastifyError,
        solicitud: FastifyRequest,
        respuesta: FastifyReply,
      ) => {
        const estado = error.statusCode ?? HttpStatus.INTERNAL_SERVER_ERROR;
        const detalle = 'La dirección no es válida. Revísela e intente de nuevo.';
        responderError(new HttpException(detalle, estado), solicitud, respuesta);
      },
    });
  }

  override mapException(error: unknown): unknown {
    const excepcion = super.mapException(error);
    if (excepcion === error || !(excepcion instanceof HttpException)) return error;
    const detalle = DETALLES[excepcion.getStatus()];
    return detalle ? new HttpException(detalle, excepcion.getStatus()) : error;
  }
}
