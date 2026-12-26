import { Contador, LimiteAlcanzado } from '../comun/limite.js';
import { LimitesService } from './limites.service.js';

const MINUTO = 60_000;
const CORREO = 'ana@ejemplo.test';
const IP = '203.0.113.1';

describe('Límites de intentos (RNF-06, RF-56)', () => {
  let limites: LimitesService;
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
    limites = new LimitesService();
  });
  afterEach(() => {
    limites.onModuleDestroy();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const fallar = (veces: number, correo = CORREO, ip = IP) => {
    for (let i = 0; i < veces; i++) limites.reservarIntento(correo, ip).fallar();
  };
  /** Segundos de espera que recibe el siguiente intento, o 0 si se admite. */
  const esperaDe = (accion: () => unknown): number => {
    try {
      accion();
      return 0;
    } catch (error) {
      if (error instanceof LimiteAlcanzado) return error.segundos;
      throw error;
    }
  };
  const siguiente = (correo = CORREO, ip = IP) =>
    esperaDe(() => limites.reservarIntento(correo, ip).devolver());

  it('5 fallos con el mismo correo e IP: 15 minutos', () => {
    fallar(4);
    expect(siguiente()).toBe(0);
    fallar(1);

    expect(siguiente()).toBe(15 * 60);
    expect(siguiente(CORREO, '203.0.113.2')).toBe(0);
    expect(siguiente('otra@ejemplo.test')).toBe(0);
  });

  it('20 fallos con el mismo correo desde varias IP: 1 hora', () => {
    for (let i = 1; i <= 5; i++) fallar(i < 5 ? 4 : 3, CORREO, `203.0.113.${i}`);
    expect(siguiente(CORREO, '203.0.113.9')).toBe(0);
    fallar(1, CORREO, '203.0.113.5');

    expect(siguiente(CORREO, '203.0.113.9')).toBe(60 * 60);
    expect(siguiente('otra@ejemplo.test', '203.0.113.9')).toBe(0);
  });

  it('50 fallos desde la misma IP con correos distintos: 15 minutos', () => {
    for (let i = 0; i < 49; i++) fallar(1, `p${i}@ejemplo.test`);
    expect(siguiente()).toBe(0);
    fallar(1, 'p49@ejemplo.test');

    expect(siguiente()).toBe(15 * 60);
    expect(siguiente(CORREO, '203.0.113.9')).toBe(0);
  });

  it('con varios límites alcanzados, informa la espera más larga', () => {
    fallar(5, CORREO, '203.0.113.1');
    vi.setSystemTime(10 * MINUTO);
    for (let i = 2; i <= 4; i++) fallar(5, CORREO, `203.0.113.${i}`);

    expect(siguiente(CORREO, '203.0.113.1')).toBe(50 * 60);
  });

  it('un intento rechazado no cuenta en los otros límites', () => {
    fallar(5);
    for (let i = 0; i < 60; i++) siguiente();

    expect(siguiente('otra@ejemplo.test')).toBe(0);
    expect(siguiente(CORREO, '203.0.113.2')).toBe(0);
  });

  it('acertar reinicia solo el contador de ese correo con esa IP', () => {
    for (let i = 1; i <= 5; i++) {
      fallar(4, CORREO, `203.0.113.${i}`);
      if (i < 5) limites.reservarIntento(CORREO, `203.0.113.${i}`).acertar();
    }

    expect(siguiente(CORREO, '203.0.113.9')).toBe(60 * 60);
  });

  it('acertar tampoco reinicia el contador de la IP', () => {
    for (let i = 0; i < 49; i++) fallar(1, `p${i}@ejemplo.test`);
    limites.reservarIntento(CORREO, IP).acertar();
    fallar(1, 'p49@ejemplo.test');

    expect(siguiente()).toBe(15 * 60);
  });

  it('devolver no suma ni reinicia', () => {
    fallar(4);
    for (let i = 0; i < 10; i++) limites.reservarIntento(CORREO, IP).devolver();
    fallar(1);

    expect(siguiente()).toBe(15 * 60);
  });

  it('120 peticiones por minuto a cada operación desde una IP', () => {
    const contar = (operacion = 'A.a', ip = IP) =>
      esperaDe(() => limites.contarPeticion(operacion, ip));
    const primeras = Array.from({ length: 120 }, () => contar());
    vi.setSystemTime(20_000);

    expect(Math.max(...primeras)).toBe(0);
    expect(contar()).toBe(40);
    expect(contar('B.b')).toBe(0);
    expect(contar('A.a', '203.0.113.2')).toBe(0);
    vi.setSystemTime(MINUTO);
    expect(contar()).toBe(0);
  });

  it('elimina de la memoria los contadores vencidos, aunque no lleguen peticiones', () => {
    const limpiar = vi.spyOn(Contador.prototype, 'limpiar');
    fallar(3);
    limites.contarPeticion('A.a', IP);
    vi.advanceTimersByTime(61 * MINUTO);

    const contadores = new Set(limpiar.mock.contexts as Contador[]);
    expect(contadores.size).toBe(4);
    expect([...contadores].map((c) => c.tamano)).toEqual([0, 0, 0, 0]);
  });
});
