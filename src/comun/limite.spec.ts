import { Contador, LimiteAlcanzado } from './limite.js';

const PLAZO = 15 * 60_000;

describe('Contador (RNF-06)', () => {
  let contador: Contador;
  beforeEach(() => void (contador = new Contador(3, PLAZO)));

  const anotar = (veces: number, ahora: number, clave = 'a') => {
    for (let i = 0; i < veces; i++) contador.anotar(clave, ahora);
  };

  it('deja intentar hasta el máximo y después dice cuánto falta', () => {
    anotar(2, 0);
    expect(contador.espera('a', 0)).toBe(0);
    anotar(1, 0);

    expect(contador.espera('a', 1_000)).toBe(PLAZO - 1_000);
    expect(contador.espera('b', 1_000)).toBe(0);
  });

  it('el plazo corre desde el primer fallo y no se alarga con los siguientes', () => {
    anotar(1, 0);
    anotar(2, PLAZO - 1);

    expect(contador.espera('a', PLAZO - 1)).toBe(1);
    expect(contador.espera('a', PLAZO)).toBe(0);
  });

  it('al cumplirse el plazo empieza otra cuenta, con su propio plazo', () => {
    anotar(3, 0);
    anotar(3, PLAZO);

    expect(contador.espera('a', PLAZO)).toBe(PLAZO);
    expect(contador.espera('a', 2 * PLAZO - 1)).toBe(1);
  });

  it('un intento en curso ocupa un lugar hasta que se libera', () => {
    anotar(2, 0);
    contador.reservar('a', 10);
    expect(contador.espera('a', 10)).toBe(PLAZO - 10);

    contador.liberar('a');
    expect(contador.espera('a', 10)).toBe(0);
  });

  it('si solo hay intentos en curso, la espera es el plazo completo', () => {
    for (let i = 0; i < 3; i++) contador.reservar('a', 0);

    expect(contador.espera('a', 0)).toBe(PLAZO);
  });

  it('el plazo no empieza al reservar, sino al fallar', () => {
    contador.reservar('a', 0);
    contador.liberar('a');
    anotar(3, 500);

    expect(contador.espera('a', PLAZO)).toBe(500);

    contador.reservar('b', 0);
    anotar(3, 500, 'b');
    expect(contador.espera('b', PLAZO)).toBe(500);
  });

  it('reiniciar olvida los fallos, pero no los intentos en curso', () => {
    anotar(1, 0);
    contador.reservar('a', 0);
    contador.reservar('a', 0);
    contador.reiniciar('a');
    expect(contador.espera('a', 0)).toBe(0);
    anotar(1, 0);
    expect(contador.espera('a', 0)).toBe(PLAZO);

    contador.liberar('a');
    contador.liberar('a');
    expect(contador.espera('a', 0)).toBe(0);
  });

  it('un intento que termina después del plazo no abre lugares de más', () => {
    contador.reservar('a', 0);
    anotar(2, 0);
    anotar(1, PLAZO);
    contador.liberar('a');
    anotar(1, PLAZO);
    expect(contador.espera('a', PLAZO)).toBe(0);
    anotar(1, PLAZO);

    expect(contador.espera('a', PLAZO)).toBe(PLAZO);
  });

  it('no guarda una clave sin fallos ni intentos en curso', () => {
    contador.reservar('a', 0);
    contador.liberar('a');
    anotar(1, 0, 'b');
    contador.reiniciar('b');

    expect(contador.tamano).toBe(0);
  });

  it('consultar una clave no la guarda', () => {
    contador.espera('a', 0);

    expect(contador.tamano).toBe(0);
  });

  it('limpiar quita de la memoria lo vencido y deja lo vigente y lo que está en curso', () => {
    anotar(1, 0, 'vencida');
    anotar(1, 1, 'vigente');
    contador.reservar('en curso', 0);

    contador.limpiar(PLAZO);

    expect(contador.tamano).toBe(2);
    contador.liberar('en curso');
    expect(contador.tamano).toBe(1);
  });
});

describe('Límite alcanzado', () => {
  it.each([
    [1, 1, '1 minuto'],
    [60_000, 60, '1 minuto'],
    [60_001, 61, '2 minutos'],
    [15 * 60_000, 900, '15 minutos'],
  ])('con %i ms por delante, redondea hacia arriba', (espera, segundos, minutos) => {
    const error = new LimiteAlcanzado('demasiados intentos', espera);

    expect(error.getStatus()).toBe(429);
    expect(error.segundos).toBe(segundos);
    expect(error.message).toBe(
      `Hubo demasiados intentos. Espere ${minutos} y vuelva a intentarlo.`,
    );
  });
});
