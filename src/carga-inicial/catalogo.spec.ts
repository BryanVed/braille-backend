import { METODOLOGIA, MODULOS, ROLES } from './catalogo.js';

// Las listas esperadas están escritas a mano: no se calculan desde el catálogo ni desde braille-core.
const PUNTOS = [
  ['punto-1', 1, 'punto uno'],
  ['punto-2', 2, 'punto dos'],
  ['punto-3', 4, 'punto tres'],
  ['punto-4', 8, 'punto cuatro'],
  ['punto-5', 16, 'punto cinco'],
  ['punto-6', 32, 'punto seis'],
];
const SERIE_1 = [
  ['a', 1, 'a'],
  ['b', 3, 'be'],
  ['c', 9, 'ce'],
  ['d', 25, 'de'],
  ['e', 17, 'e'],
  ['f', 11, 'efe'],
  ['g', 27, 'ge'],
  ['h', 19, 'hache'],
  ['i', 10, 'i'],
  ['j', 26, 'jota'],
];
const SERIE_2 = [
  ['k', 5, 'ka'],
  ['l', 7, 'ele'],
  ['m', 13, 'eme'],
  ['n', 29, 'ene'],
  ['o', 21, 'o'],
  ['p', 15, 'pe'],
  ['q', 31, 'cu'],
  ['r', 23, 'erre'],
  ['s', 14, 'ese'],
  ['t', 30, 'te'],
];
const SERIE_3 = [
  ['u', 37, 'u'],
  ['v', 39, 'uve'],
  ['x', 45, 'equis'],
  ['y', 61, 'ye'],
  ['z', 53, 'zeta'],
];
const ENIE_Y_W = [
  ['ñ', 59, 'eñe'],
  ['w', 58, 'uve doble'],
];

const bloquesDe = (codigo: string) =>
  MODULOS.find((m) => m.codigo === codigo)?.bloques.map((bloque) =>
    bloque.map((s) => [s.caracter, s.mascara, s.nombreHablado]),
  );
const simbolosDeTipo = (tipo: string) =>
  MODULOS.flatMap((m) => m.bloques.flat()).filter((s) => s.tipo === tipo);

describe('Roles (RF-29)', () => {
  it('son estudiante, tutor y administrador', () => {
    expect(ROLES).toEqual([
      { id: 1, nombre: 'estudiante' },
      { id: 2, nombre: 'tutor' },
      { id: 3, nombre: 'administrador' },
    ]);
  });
});

describe('Metodología por series (RF-08, RN-28)', () => {
  it('es la predeterminada y su fuente cabe en la columna', () => {
    expect(METODOLOGIA).toEqual({
      nombre: 'Series',
      fuente:
        'Enseñanza por series descrita por tiflólogos en las entrevistas EXP-1 y VAL-1 del ' +
        'proyecto. División en módulos: decisión del equipo (Entregable 4, versión 0.6.2, RF-08 y D7).',
      esPredeterminada: true,
    });
    expect(METODOLOGIA.fuente.length).toBeLessThanOrEqual(255);
  });

  it('ofrece los módulos 0 a 3 en ese orden, sin el módulo 4', () => {
    expect(MODULOS.map((m) => [m.codigo, m.nombre, m.orden, m.tipoModulo])).toEqual([
      ['M0', 'Conocer el cajetín', 0, 'CAJETIN'],
      ['M1', 'Serie 1', 1, 'NUCLEO'],
      ['M2', 'Serie 2', 2, 'NUCLEO'],
      ['M3', 'Últimas letras', 3, 'NUCLEO'],
    ]);
  });

  it('el módulo 0 enseña los seis puntos', () => {
    expect(bloquesDe('M0')).toEqual([PUNTOS]);
  });

  it('el módulo 1 enseña de la a a la j', () => {
    expect(bloquesDe('M1')).toEqual([SERIE_1]);
  });

  it('el módulo 2 enseña de la k a la t, sin la ñ', () => {
    expect(bloquesDe('M2')).toEqual([SERIE_2]);
  });

  it('el módulo 3 separa u, v, x, y, z de ñ y w', () => {
    expect(bloquesDe('M3')).toEqual([SERIE_3, ENIE_Y_W]);
  });

  it('tiene seis puntos y las 27 letras, sin omisiones ni duplicados', () => {
    const letras = simbolosDeTipo('LETRA_NUCLEO');

    expect(simbolosDeTipo('PUNTO')).toHaveLength(6);
    expect(letras.map((s) => s.caracter).sort()).toEqual([...'abcdefghijklmnñopqrstuvwxyz'].sort());
    expect(new Set(letras.map((s) => s.mascara)).size).toBe(27);
    expect(simbolosDeTipo('SIGNO_COMPLEMENTARIO')).toEqual([]);
  });

  it('solo describe la forma de las seis letras que la traen en braille-core', () => {
    const simbolos = MODULOS.flatMap((m) => m.bloques.flat());
    const conForma = simbolos.filter((s) => s.descripcionForma !== null);

    expect(simbolos).toHaveLength(33);
    expect(conForma.map((s) => [s.caracter, s.descripcionForma])).toEqual([
      ['d', 'codo a la derecha'],
      ['f', 'codo a la izquierda'],
      ['h', 'codo hacia abajo'],
      ['j', 'codo hacia abajo, a la derecha'],
      ['o', 'triángulo de lado, como punta de flecha'],
      ['x', 'las cuatro esquinas'],
    ]);
  });
});
