import type { INestApplication } from '@nestjs/common';
import { ROUTE_ARGS_METADATA, RouteParamtypes } from '@nestjs/common/internal';
import { z } from 'zod';
import { sesionDeLaPeticion } from '../../src/comun/acceso.js';
import { operacionesDe } from './operaciones.js';

const { BODY, QUERY, PARAM, HEADERS, IP, HOST, COOKIES, SIGNED_COOKIES } = RouteParamtypes;
/** No traen el cuerpo, la consulta ni la ruta, así que no necesitan esquema. */
const SIN_ESQUEMA = [HEADERS, IP, HOST, COOKIES, SIGNED_COOKIES];

interface Parametro {
  data?: unknown;
  /** Solo la tienen los decoradores propios. */
  factory?: unknown;
  schema?: unknown;
}

/**
 * Parámetros de todas las operaciones de la API que podrían recibir datos sin validar (ADR-0023).
 * Solo admite lo que conoce: `@Res`, `@Req` o un decorador propio también aparecen, porque desde
 * ellos se puede leer la petición completa. El único propio que admite es `@SesionActual()`.
 */
export function entradasSinEsquema(app: INestApplication): string[] {
  return operacionesDe(app).flatMap(({ nombre, controlador, metodo }) => {
    const parametros = (Reflect.getMetadata(ROUTE_ARGS_METADATA, controlador, metodo) ??
      {}) as Record<string, Parametro>;
    return Object.entries(parametros).flatMap(([clave, parametro]) => {
      const tipo = Number(clave.split(':')[0]) as RouteParamtypes;
      if (SIN_ESQUEMA.includes(tipo) || esLaSesion(parametro) || estaValidado(tipo, parametro))
        return [];
      return [`${nombre}: ${RouteParamtypes[tipo] ?? 'decorador propio'}`];
    });
  });
}

/** Se reconoce por su función, no por el tipo: otro decorador propio no pasa. */
const esLaSesion = ({ factory, data }: Parametro): boolean =>
  factory === sesionDeLaPeticion && data === undefined;

function estaValidado(tipo: RouteParamtypes, { data, schema }: Parametro): boolean {
  if (!(schema instanceof z.ZodType)) return false;
  if (tipo === PARAM) return true;
  // Con `@Body('campo')` los demás campos se ignoran en lugar de rechazarse.
  if (tipo !== BODY && tipo !== QUERY) return false;
  return data === undefined && !tieneObjetosAbiertos(schema);
}

/** En el esquema JSON de una entrada, solo `z.strictObject` pone `additionalProperties: false`. */
function tieneObjetosAbiertos(esquema: z.ZodType): boolean {
  const revisar = (nodo: unknown): boolean => {
    if (typeof nodo !== 'object' || nodo === null) return false;
    const { type, additionalProperties } = nodo as Record<string, unknown>;
    if (type === 'object' && additionalProperties !== false) return true;
    return Object.values(nodo).some(revisar);
  };
  return revisar(z.toJSONSchema(esquema, { io: 'input', unrepresentable: 'any' }));
}
