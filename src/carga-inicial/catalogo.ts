import type { TipoModulo, TipoSimbolo } from '../generated/prisma/enums.js';

export interface SimboloInicial {
  caracter: string;
  nombreHablado: string;
  tipo: TipoSimbolo;
  /** El bit (i − 1) es el punto i (ADR-0006). */
  mascara: number;
  /** Forma al tacto. NULL si braille-core no trae `figura`: nunca se inventa. */
  descripcionForma: string | null;
}

export interface ModuloInicial {
  codigo: string;
  nombre: string;
  orden: number;
  tipoModulo: TipoModulo;
  /** Signos en orden de enseñanza, separados en bloques. */
  bloques: SimboloInicial[][];
}

const punto = (numero: number, enPalabras: string): SimboloInicial => ({
  caracter: `punto-${numero}`,
  nombreHablado: `punto ${enPalabras}`,
  tipo: 'PUNTO',
  mascara: 1 << (numero - 1),
  descripcionForma: null,
});

const letra = (
  caracter: string,
  mascara: number,
  nombreHablado: string,
  descripcionForma: string | null = null,
): SimboloInicial => ({
  caracter,
  nombreHablado,
  tipo: 'LETRA_NUCLEO',
  mascara,
  descripcionForma,
});

export const ROLES = [
  { id: 1, nombre: 'estudiante' },
  { id: 2, nombre: 'tutor' },
  { id: 3, nombre: 'administrador' },
];

/** La fuente la ve el tutor al escoger metodología (RF-32a). */
export const METODOLOGIA = {
  nombre: 'Series',
  fuente:
    'Enseñanza por series descrita por tiflólogos en las entrevistas EXP-1 y VAL-1 del proyecto. ' +
    'División en módulos: decisión del equipo (Entregable 4, versión 0.6.2, RF-08 y D7).',
  esPredeterminada: true,
};

/**
 * Módulos 0 a 3 de la metodología por series (RF-08). Es una copia de `tabla.ts` y `modulos.ts` de
 * braille-core, la fuente de verdad (ADR-0006): `braille-core.spec.ts` comprueba que coincidan.
 * Para corregir un signo se cambia allá, luego aquí, y se ejecuta `pnpm db:cargar`.
 */
export const MODULOS: ModuloInicial[] = [
  {
    codigo: 'M0',
    nombre: 'Conocer el cajetín',
    orden: 0,
    tipoModulo: 'CAJETIN',
    bloques: [
      [
        punto(1, 'uno'),
        punto(2, 'dos'),
        punto(3, 'tres'),
        punto(4, 'cuatro'),
        punto(5, 'cinco'),
        punto(6, 'seis'),
      ],
    ],
  },
  {
    codigo: 'M1',
    nombre: 'Serie 1',
    orden: 1,
    tipoModulo: 'NUCLEO',
    bloques: [
      [
        letra('a', 1, 'a'),
        letra('b', 3, 'be'),
        letra('c', 9, 'ce'),
        letra('d', 25, 'de', 'codo a la derecha'),
        letra('e', 17, 'e'),
        letra('f', 11, 'efe', 'codo a la izquierda'),
        letra('g', 27, 'ge'),
        letra('h', 19, 'hache', 'codo hacia abajo'),
        letra('i', 10, 'i'),
        letra('j', 26, 'jota', 'codo hacia abajo, a la derecha'),
      ],
    ],
  },
  {
    codigo: 'M2',
    nombre: 'Serie 2',
    orden: 2,
    tipoModulo: 'NUCLEO',
    bloques: [
      [
        letra('k', 5, 'ka'),
        letra('l', 7, 'ele'),
        letra('m', 13, 'eme'),
        letra('n', 29, 'ene'),
        letra('o', 21, 'o', 'triángulo de lado, como punta de flecha'),
        letra('p', 15, 'pe'),
        letra('q', 31, 'cu'),
        letra('r', 23, 'erre'),
        letra('s', 14, 'ese'),
        letra('t', 30, 'te'),
      ],
    ],
  },
  {
    codigo: 'M3',
    nombre: 'Últimas letras',
    orden: 3,
    tipoModulo: 'NUCLEO',
    bloques: [
      [
        letra('u', 37, 'u'),
        letra('v', 39, 'uve'),
        letra('x', 45, 'equis', 'las cuatro esquinas'),
        letra('y', 61, 'ye'),
        letra('z', 53, 'zeta'),
      ],
      // No siguen la serie 3: son la g y la j más el punto 6.
      [letra('ñ', 59, 'eñe'), letra('w', 58, 'uve doble')],
    ],
  },
];
