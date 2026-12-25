import {
  BadRequestException,
  Injectable,
  Logger,
  StandardSchemaValidationPipe,
  type ArgumentMetadata,
} from '@nestjs/common';
import { z } from 'zod';

/** Qué debe corregir la persona en un dato. Nunca repite el valor recibido. */
export interface ErrorDeCampo {
  campo: string;
  mensaje: string;
}

/** 400 con la lista de datos por corregir. `FiltroProblemDetails` la envía en `errores`. */
export class EntradaInvalida extends BadRequestException {
  constructor(readonly errores: ErrorDeCampo[]) {
    super();
  }
}

/** Nombre que recibe en `errores` una entrada completa, cuando el problema no es de un campo. */
const ENTRADAS: Partial<Record<ArgumentMetadata['type'], string>> = {
  body: 'cuerpo',
  query: 'consulta',
  param: 'ruta',
};

/**
 * Valida cada cuerpo, consulta y parámetro de ruta con su esquema de Zod (ADR-0023). La tubería de
 * Nest deja pasar una entrada sin esquema; esta falla, para que ningún dato llegue sin validar.
 */
@Injectable()
export class ValidacionPipe extends StandardSchemaValidationPipe {
  private readonly registro = new Logger('Validación');

  override async transform<T>(valor: T, metadatos: ArgumentMetadata): Promise<T> {
    const { type, data, schema } = metadatos;
    const entrada = ENTRADAS[type];
    if (!entrada) return valor;
    if (!(schema instanceof z.ZodType)) {
      this.registro.error(`Falta el esquema de Zod: ${data ? `${type} ${data}` : type}`);
      throw new Error('Entrada sin esquema');
    }

    const resultado = await schema.safeParseAsync(valor, {
      error: ({ code, path }) => mensajePorDefecto(code, !data && !path?.length),
    });
    if (resultado.success) return resultado.data as T;
    const errores = resultado.error.issues.map(({ path, message }): ErrorDeCampo => ({
      campo: path.join('.') || data || entrada,
      mensaje: message,
    }));
    throw new EntradaInvalida(errores);
  }
}

/** Texto para las reglas sin mensaje propio: los de Zod están en inglés o mal traducidos. */
function mensajePorDefecto(code: string, esLaEntradaCompleta: boolean): string {
  if (code === 'unrecognized_keys')
    return 'Se envió un dato que no se esperaba. Revise los datos e intente de nuevo.';
  if (code === 'invalid_type' && esLaEntradaCompleta) {
    return 'Faltan los datos o no tienen el formato esperado. Revíselos e intente de nuevo.';
  }
  return 'Revise este dato.';
}
