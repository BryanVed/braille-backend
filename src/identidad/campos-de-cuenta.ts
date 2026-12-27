import { z } from 'zod';
import { diaEnBogota } from '../comun/fecha.js';
import { AUTORIZACION_ACUDIENTE, AUTORIZACION_DATOS } from './autorizacion-datos.js';
import { faltasDeNombre } from './guardar-cuenta.js';

// Los datos de la cuenta de otra persona. Los mensajes los escucha quien la crea.
const SIN_CONFIRMAR = 'Confirme que la persona autorizó el tratamiento de sus datos.';
const OTRA_VERSION =
  'El texto de la autorización cambió. Revíselo con la persona y vuelva a intentarlo.';

/** El nombre llega con los espacios de alrededor. */
export const crearCampoNombre = (siFalta: string) =>
  z
    .string({ error: siFalta })
    .superRefine((texto, contexto) => {
      for (const falta of faltasDeNombre(texto.trim(), siFalta)) contexto.addIssue(falta);
      // PostgreSQL no guarda el carácter nulo, y los demás no se escuchan.
      if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(texto.trim()))
        contexto.addIssue('Quite las tabulaciones y los saltos de línea.');
    })
    .meta({
      description: 'Hasta 100 caracteres. No cuentan los espacios alrededor.',
      example: 'Ana',
    });

/** La que dio el titular de la cuenta. */
export const campoAutorizacion = z
  .strictObject(
    {
      confirmada: z.literal(true, { error: SIN_CONFIRMAR }).meta({
        description: 'La persona ya autorizó el tratamiento de sus datos personales.',
      }),
      version: z
        .string({ error: OTRA_VERSION })
        .refine((version) => version === AUTORIZACION_DATOS.version, OTRA_VERSION)
        .meta({ description: 'La del texto que autorizó la persona. Debe ser la vigente.' }),
    },
    // Un campo de más conserva su propio mensaje.
    { error: ({ code }) => (code === 'invalid_type' ? SIN_CONFIRMAR : undefined) },
  )
  .meta({ description: 'Autorización de tratamiento de datos personales (Ley 1581 de 2012).' });

const FIRMA_SIN_CONFIRMAR =
  'Confirme que el acudiente es el representante legal del menor y que firmó la autorización.';
const FIRMA_DE_OTRA_VERSION =
  'El texto de la autorización cambió. El acudiente debe firmar la versión nueva.';
const SIN_FECHA = 'Escriba la fecha en que el acudiente firmó. No puede ser posterior a hoy.';
/**
 * Antes no existía el formato del acudiente. Detiene un año mal escrito, como 2006 por 2026: ninguna operación
 * corrige la fecha guardada. El texto del error la nombra.
 */
const PRIMERA_FIRMA = '2026-01-01';
const FECHA_ANTIGUA =
  'Revise la fecha en que el acudiente firmó. Debe estar entre el 1 de enero de 2026 y hoy.';

/** La autorización que firmó el acudiente de un menor (RN-05). No admite ningún dato suyo. */
export const camposDeAutorizacionDelAcudiente = {
  confirmada: z.literal(true, { error: FIRMA_SIN_CONFIRMAR }).meta({
    description: 'El acudiente es el representante legal del menor y firmó la autorización.',
  }),
  version: z
    .string({ error: FIRMA_DE_OTRA_VERSION })
    .refine((version) => version === AUTORIZACION_ACUDIENTE.version, FIRMA_DE_OTRA_VERSION)
    .meta({ description: 'La del formato que firmó el acudiente. Debe ser la vigente.' }),
  // Con el mismo formato, el orden de los textos es el de las fechas.
  fechaFirma: z.iso
    .date({ error: SIN_FECHA, abort: true })
    .superRefine((dia, contexto) => {
      if (dia < PRIMERA_FIRMA) contexto.addIssue(FECHA_ANTIGUA);
      else if (dia > diaEnBogota()) contexto.addIssue(SIN_FECHA);
    })
    .meta({
      description: 'Desde el 1 de enero de 2026 hasta hoy, según el día en Colombia.',
      example: '2026-03-02',
    }),
};
