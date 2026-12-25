import type { INestApplication } from '@nestjs/common';
import { ROUTE_ARGS_METADATA, RouteParamtypes } from '@nestjs/common/internal';
import { MetadataScanner, ModulesContainer } from '@nestjs/core';
import { z } from 'zod';

const { BODY, QUERY, PARAM, HEADERS, IP, HOST, COOKIES, SIGNED_COOKIES } = RouteParamtypes;
/** No traen el cuerpo, la consulta ni la ruta, así que no necesitan esquema. */
const SIN_ESQUEMA = [HEADERS, IP, HOST, COOKIES, SIGNED_COOKIES];

interface Parametro {
  data?: unknown;
  schema?: unknown;
}

/**
 * Parámetros de todas las operaciones de la API que podrían recibir datos sin validar (ADR-0023).
 * Solo admite lo que conoce: un decorador propio, `@Res` o `@Req` también aparecen, porque desde
 * ellos se puede leer la petición completa.
 */
export function entradasSinEsquema(app: INestApplication): string[] {
  const metodosDe = new MetadataScanner();
  const faltantes: string[] = [];
  for (const modulo of app.get(ModulesContainer).values()) {
    for (const { metatype } of modulo.controllers.values()) {
      if (typeof metatype !== 'function') continue;
      for (const metodo of metodosDe.getAllMethodNames(metatype.prototype as object)) {
        const parametros = (Reflect.getMetadata(ROUTE_ARGS_METADATA, metatype, metodo) ??
          {}) as Record<string, Parametro>;
        for (const [clave, parametro] of Object.entries(parametros)) {
          const tipo = Number(clave.split(':')[0]) as RouteParamtypes;
          if (SIN_ESQUEMA.includes(tipo) || estaValidado(tipo, parametro)) continue;
          faltantes.push(
            `${metatype.name}.${metodo}: ${RouteParamtypes[tipo] ?? 'decorador propio'}`,
          );
        }
      }
    }
  }
  return faltantes;
}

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
