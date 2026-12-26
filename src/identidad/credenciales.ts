import { hash, verify } from '@node-rs/argon2';
import { z } from 'zod';

const MINIMO = 8;
const MAXIMO = 128;
const MAXIMO_CORREO = 254;

/** Argon2id con 19 MiB, 2 pasadas y 1 hilo. Se fijan para que otra versión del paquete no los cambie. */
const ARGON2ID = { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 };

/** El correo se guarda y se busca siempre así. */
export const normalizarCorreo = (texto: string): string => texto.trim().toLowerCase();

/** Lo que hay que corregir en un correo ya normalizado. */
export function faltasDeCorreo(correo: string): string[] {
  if (!correo) return ['Escriba su correo.'];
  if (correo.length > MAXIMO_CORREO) return [`Use ${MAXIMO_CORREO} caracteres como máximo.`];
  if (!z.email().safeParse(correo).success)
    return ['Escriba el correo completo, como nombre@ejemplo.com.'];
  return [];
}

/** Una letra con tilde puede llegar como un carácter o como dos: así es siempre la misma. */
export const normalizarContrasena = (texto: string): string => texto.normalize('NFC');

/**
 * Todo lo que le falta a una contraseña nueva. Solo se usa al crearla, nunca al entrar. Un símbolo es lo
 * que no es letra, número, espacio ni carácter invisible, como el braille vacío (U+2800).
 */
export function faltasDeContrasena(contrasena: string): string[] {
  const texto = normalizarContrasena(contrasena);
  const largo = [...texto].length;
  const reglas: [cumple: boolean, falta: string][] = [
    [largo >= MINIMO, `Use al menos ${MINIMO} caracteres.`],
    [largo <= MAXIMO, `Use ${MAXIMO} caracteres como máximo.`],
    [/\p{Lu}/u.test(texto), 'Agregue una letra mayúscula.'],
    [
      /[^\p{L}\p{M}\p{N}\s\p{C}\u2800]/u.test(texto),
      'Agregue un símbolo, como punto, guion o asterisco. Los espacios y las tildes no cuentan.',
    ],
    [!/[\p{Cc}\p{Zl}\p{Zp}]/u.test(texto), 'Quite las tabulaciones y los saltos de línea.'],
  ];
  return reglas.flatMap(([cumple, falta]) => (cumple ? [] : [falta]));
}

export const crearHuella = (contrasena: string): Promise<string> =>
  hash(normalizarContrasena(contrasena), ARGON2ID);

export const coincide = (huella: string, contrasena: string): Promise<boolean> =>
  verify(huella, normalizarContrasena(contrasena));
