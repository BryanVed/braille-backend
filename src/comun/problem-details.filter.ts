import {
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ConflictoConMotivo, type MotivoDeConflicto } from './conflicto.js';
import { DatosIncoherentes } from './datos-incoherentes.js';
import { LimiteAlcanzado } from './limite.js';
import { EntradaInvalida, type ErrorDeCampo } from './validacion.pipe.js';

/** Cuerpo de error según RFC 9457 (Problem Details for HTTP APIs). */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  /** Los datos que no son válidos o que no coinciden con los del sistema, cuando los hay. */
  errores?: ErrorDeCampo[];
  /** Solo en los conflictos que el sitio trata distinto. */
  motivo?: MotivoDeConflicto;
}

const TITULOS: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'Solicitud inválida',
  [HttpStatus.UNAUTHORIZED]: 'No autenticado',
  [HttpStatus.FORBIDDEN]: 'Sin permiso',
  [HttpStatus.NOT_FOUND]: 'Recurso no encontrado',
  [HttpStatus.CONFLICT]: 'Conflicto',
  [HttpStatus.GONE]: 'Ya no disponible',
  [HttpStatus.PAYLOAD_TOO_LARGE]: 'Datos demasiado grandes',
  [HttpStatus.URI_TOO_LONG]: 'Dirección demasiado larga',
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE]: 'Formato no admitido',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'Datos no procesables',
  [HttpStatus.TOO_MANY_REQUESTS]: 'Demasiadas solicitudes',
  [HttpStatus.INTERNAL_SERVER_ERROR]: 'Error interno',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'Servicio no disponible',
};

const registro = new Logger('Errores');

/**
 * Convierte cualquier error en Problem Details con mensajes en español claro:
 * el frontend los muestra y el lector de pantalla los lee tal cual.
 */
@Catch()
export class FiltroProblemDetails implements ExceptionFilter {
  catch(excepcion: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    responderError(excepcion, http.getRequest<FastifyRequest>(), http.getResponse<FastifyReply>());
  }
}

/**
 * De un error 500 solo se registra su origen: el mensaje puede traer datos personales, así que no va
 * ni al cliente ni al registro.
 */
export function responderError(
  excepcion: unknown,
  solicitud: FastifyRequest,
  respuesta: FastifyReply,
): void {
  const status =
    excepcion instanceof HttpException ? excepcion.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
  const cuerpo: ProblemDetails = {
    type: 'about:blank',
    title: TITULOS[status] ?? 'Error',
    status,
    instance: rutaSinConsulta(solicitud),
  };

  if (status === HttpStatus.INTERNAL_SERVER_ERROR) {
    registro.error(describirOrigen(excepcion, solicitud));
  } else if (excepcion instanceof EntradaInvalida) {
    cuerpo.errores = excepcion.errores;
  } else if (excepcion instanceof HttpException) {
    const contenido = excepcion.getResponse();
    const mensaje =
      typeof contenido === 'string' ? contenido : (contenido as { message?: unknown }).message;
    if (typeof mensaje === 'string') cuerpo.detail = traducir(mensaje, solicitud);
  }
  if (excepcion instanceof DatosIncoherentes) cuerpo.errores = excepcion.errores;
  if (excepcion instanceof ConflictoConMotivo) cuerpo.motivo = excepcion.motivo;
  if (excepcion instanceof LimiteAlcanzado)
    void respuesta.header('retry-after', String(excepcion.segundos));

  void respuesta
    .status(status)
    .header('content-type', 'application/problem+json; charset=utf-8')
    .send(cuerpo);
}

/** La consulta puede traer datos que no deben repetirse en un error (ADR-0023). */
function rutaSinConsulta({ url }: FastifyRequest): string {
  return url.split(/[?#]/, 1)[0] ?? '';
}

/** Textos que Nest escribe en inglés: una ruta inexistente y una petición de otro origen. */
function traducir(mensaje: string, solicitud: FastifyRequest): string {
  if (mensaje.startsWith(`Cannot ${solicitud.method} `))
    return `No existe la ruta ${solicitud.method} ${rutaSinConsulta(solicitud)}`;
  if (mensaje.startsWith('Cross-origin request detected'))
    return 'La petición viene de un sitio no autorizado. Abra el sitio oficial y repita la acción desde allí.';
  return mensaje;
}

/** Operación, tipo, código y traza. Sin el mensaje, los datos ni la dirección real. */
function describirOrigen(error: unknown, solicitud: FastifyRequest): string {
  const operacion = `${solicitud.method} ${solicitud.routeOptions.url ?? '(sin ruta)'}`;
  if (!(error instanceof Error)) return `${operacion}: se lanzó un valor que no es un error`;
  const tipo = /^[A-Za-z]+$/.test(error.name) ? error.name : 'Error';
  const { code } = error as { code?: unknown };
  const codigo = typeof code === 'string' && /^[A-Z0-9_]+$/.test(code) ? ` ${code}` : '';
  return `${operacion}: ${tipo}${codigo}${trazaSinMensaje(error)}`;
}

/**
 * La traza empieza con el mensaje, que puede tener varias líneas y parecer parte de ella. Si no se
 * puede separar con certeza, se omite.
 */
function trazaSinMensaje({ message, stack = '' }: Error): string {
  const inicio = message ? stack.indexOf(message) : -1;
  if (inicio < 0) return '';
  const traza = stack.slice(inicio + message.length);
  return traza.startsWith('\n    at ') ? traza : '';
}
