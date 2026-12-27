import { z } from 'zod';

const MAXIMO_NOMBRE = 100;

/** Lo que hay que corregir en un nombre sin espacios alrededor. */
export function faltasDeNombre(nombre: string, siFalta = 'Escriba su nombre.'): string[] {
  if (!nombre) return [siFalta];
  return [...nombre].length > MAXIMO_NOMBRE ? [`Use ${MAXIMO_NOMBRE} caracteres como máximo.`] : [];
}

/** El nombre llega con los espacios de alrededor. */
export const crearCampoNombre = (siFalta: string, ejemplo = 'Ana') =>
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
      example: ejemplo,
    });
