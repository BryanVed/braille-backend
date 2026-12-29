import { resultadoDeEscritura, resultadoDePuntos } from './resultado.js';

/** La máscara de unos puntos: el bit (i − 1) es el punto i. */
const puntos = (...numeros: number[]) => numeros.reduce((m, n) => m | (1 << (n - 1)), 0);

describe('Resultado de una respuesta (RN-53, RF-15)', () => {
  it.each([
    ['acierto', puntos(1, 4, 5), puntos(1, 4, 5), 'ACIERTO'],
    ['en espejo', puntos(1, 4, 5), puntos(1, 2, 4), 'ESPEJO'],
    ['le falta un punto', puntos(1, 4, 5), puntos(1, 4), 'FALTANTE'],
    ['le sobra un punto', puntos(1, 4, 5), puntos(1, 4, 5, 6), 'SOBRANTE'],
    ['le falta uno y le sobra otro', puntos(1, 4, 5), puntos(1, 4, 6), 'MIXTO'],
    // El orden decide: también le falta uno y le sobra otro.
    ['el espejo va antes que el mixto', puntos(1), puntos(4), 'ESPEJO'],
    // Su espejo es ella misma.
    ['el acierto va antes que el espejo', puntos(1, 4), puntos(1, 4), 'ACIERTO'],
    ['todos los puntos', puntos(1), 63, 'SOBRANTE'],
  ])('caso 343: una letra escrita, %s', (_caso, esperada, respuesta, resultado) => {
    expect(resultadoDeEscritura(esperada, respuesta)).toBe(resultado);
  });

  it('caso 343: el espejo intercambia las columnas de cualquier signo', () => {
    // La e y la i son la misma forma en espejo, igual que la d y la f, y la h y la j.
    for (const [una, otra] of [
      [puntos(1, 5), puntos(2, 4)],
      [puntos(1, 4, 5), puntos(1, 2, 4)],
      [puntos(1, 2, 5), puntos(2, 4, 5)],
      [puntos(3), puntos(6)],
    ] as const) {
      expect(resultadoDeEscritura(una, otra)).toBe('ESPEJO');
      expect(resultadoDeEscritura(otra, una)).toBe('ESPEJO');
    }
  });

  it('caso 343: un punto solo se acierta o se falla', () => {
    expect(resultadoDePuntos(puntos(3), puntos(3))).toBe('ACIERTO');
    // Ni espejo ni sobrante: esas clases son solo de las letras.
    expect(resultadoDePuntos(puntos(3), puntos(6))).toBe('ERROR');
    expect(resultadoDePuntos(puntos(3), puntos(3, 6))).toBe('ERROR');
  });
});
