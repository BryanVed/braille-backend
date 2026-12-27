import { z } from 'zod';
import { AUTORIZACION_DATOS } from './autorizacion-datos.js';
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
