import { randomInt } from 'node:crypto';

/**
 * Plantas, animales, paisajes e instrumentos. Ninguna es un nombre de persona, un insulto, un rasgo del
 * cuerpo ni una palabra sobre la vista. Al agregar una, revisar lo mismo.
 */
export const PALABRAS = [
  'Acordeón',
  'Arpa',
  'Arrayán',
  'Arrecife',
  'Bambú',
  'Cacao',
  'Cascada',
  'Cedro',
  'Ceiba',
  'Colibrí',
  'Cometa',
  'Cóndor',
  'Eucalipto',
  'Frailejón',
  'Galaxia',
  'Girasol',
  'Guacamayo',
  'Guadua',
  'Guitarra',
  'Laguna',
  'Maíz',
  'Manantial',
  'Maraca',
  'Marimba',
  'Montaña',
  'Orquídea',
  'Páramo',
  'Planeta',
  'Roble',
  'Sendero',
  'Tambor',
  'Tiple',
  'Trébol',
  'Tucán',
  'Turpial',
  'Violín',
  'Volcán',
] as const;

/** Desde 2100 no se confunde con un año de nacimiento, y con cuatro cifras no parece un código de acceso. */
const PRIMER_NUMERO = 2_100;
const DESPUES_DEL_ULTIMO = 10_000;

/**
 * Clave de `pg_advisory_xact_lock`. Es una sola para todos los registros previos: con una por seudónimo, dos
 * que prueben varios podrían esperarse entre ellos. Se toma después de bloquear las cuentas.
 */
export const BLOQUEO_DE_SEUDONIMOS = 5_184;

/** Un seudónimo como «Colibrí 4827» (RN-05). Sale al azar, de ningún dato del menor. */
export function generarSeudonimo(): string {
  const palabra = PALABRAS[randomInt(PALABRAS.length)]!;
  return `${palabra} ${randomInt(PRIMER_NUMERO, DESPUES_DEL_ULTIMO)}`;
}
