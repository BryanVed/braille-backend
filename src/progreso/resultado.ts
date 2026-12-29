import type { ResultadoIntento } from '../generated/prisma/client.js';

/** La clase de una letra escrita (RN-53). El orden decide: un espejo también tiene puntos de más y de menos. */
export function resultadoDeEscritura(esperada: number, respuesta: number): ResultadoIntento {
  if (respuesta === esperada) return 'ACIERTO';
  if (respuesta === enEspejo(esperada)) return 'ESPEJO';
  if ((respuesta & ~esperada) === 0) return 'FALTANTE';
  if ((esperada & ~respuesta) === 0) return 'SOBRANTE';
  return 'MIXTO';
}

/** Un punto solo se acierta o se falla. */
export function resultadoDePuntos(esperada: number, respuesta: number): ResultadoIntento {
  return respuesta === esperada ? 'ACIERTO' : 'ERROR';
}

/** Intercambia las columnas: los puntos 1, 2 y 3 con los puntos 4, 5 y 6. */
function enEspejo(mascara: number): number {
  return ((mascara & 0b111) << 3) | (mascara >> 3);
}
