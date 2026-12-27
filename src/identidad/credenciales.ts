import { hash, verify } from '@node-rs/argon2';
import { z } from 'zod';

const MINIMO = 8;
const MAXIMO = 128;
const MAXIMO_CORREO = 254;

/** Argon2id con 19 MiB, 2 pasadas y 1 hilo. Se fijan para que otra versión del paquete no los cambie. */
const ARGON2ID = { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 };

/**
 * Huella de un texto al azar que nadie conoce. Se compara contra ella cuando no hay una real, para que la
 * demora no lo revele (RN-12). Si cambian los parámetros, hay que generar otra.
 */
export const HUELLA_DE_RELLENO =
  '$argon2id$v=19$m=19456,t=2,p=1$rs/5Ttk5O12XeU5WlIytRg$jfVVeisnphXgHKPukg4YNWA6b/qvDDbW23xHi/XI174';

/** El correo se guarda y se busca siempre así. */
export const normalizarCorreo = (texto: string): string => texto.trim().toLowerCase();

const SIN_CORREO = 'Escriba su correo.';

/** Lo que hay que corregir en un correo ya normalizado. */
export function faltasDeCorreo(correo: string, siFalta = SIN_CORREO): string[] {
  if (!correo) return [siFalta];
  if (correo.length > MAXIMO_CORREO) return [`Use ${MAXIMO_CORREO} caracteres como máximo.`];
  if (!z.email().safeParse(correo).success)
    return ['Escriba el correo completo, como nombre@ejemplo.com.'];
  return [];
}

/** El correo en una entrada de la API. Llega sin normalizar. `siFalta` cambia si es el de otra persona. */
export const crearCampoCorreo = (siFalta = SIN_CORREO) =>
  z
    .string({ error: siFalta })
    .superRefine((texto, contexto) => {
      for (const falta of faltasDeCorreo(normalizarCorreo(texto), siFalta))
        contexto.addIssue(falta);
    })
    .meta({
      description:
        'Un correo de hasta 254 caracteres. No distingue mayúsculas ni los espacios alrededor.',
      example: 'nombre@ejemplo.com',
    });

/** El correo de quien hace la petición. */
export const campoCorreo = crearCampoCorreo();

/** Una letra con tilde puede llegar como un carácter o como dos: así es siempre la misma. */
export const normalizarContrasena = (texto: string): string => texto.normalize('NFC');

/** Caracteres, sin importar si la tilde llega aparte. */
const largoDe = (contrasena: string): number => [...normalizarContrasena(contrasena)].length;

/** Lo único que se revisa también al entrar. */
export const faltaDeLargoMaximo = (contrasena: string): string[] =>
  largoDe(contrasena) > MAXIMO ? [`Use ${MAXIMO} caracteres como máximo.`] : [];

/**
 * Todo lo que le falta a una contraseña nueva. Solo se usa al crearla, nunca al entrar. Un símbolo es lo
 * que no es letra, número, espacio ni carácter invisible, como el braille vacío (U+2800).
 */
export function faltasDeContrasena(contrasena: string): string[] {
  const texto = normalizarContrasena(contrasena);
  const reglas: [cumple: boolean, falta: string][] = [
    [largoDe(texto) >= MINIMO, `Use al menos ${MINIMO} caracteres.`],
    [/\p{Lu}/u.test(texto), 'Agregue una letra mayúscula.'],
    [
      /[^\p{L}\p{M}\p{N}\s\p{C}\u2800]/u.test(texto),
      'Agregue un símbolo, como punto, guion o asterisco. Los espacios y las tildes no cuentan.',
    ],
    [!/[\p{Cc}\p{Zl}\p{Zp}]/u.test(texto), 'Quite las tabulaciones y los saltos de línea.'],
  ];
  return [
    ...faltaDeLargoMaximo(texto),
    ...reglas.flatMap(([cumple, falta]) => (cumple ? [] : [falta])),
  ];
}

export const crearHuella = (contrasena: string): Promise<string> =>
  hash(normalizarContrasena(contrasena), ARGON2ID);

export const coincide = (huella: string, contrasena: string): Promise<boolean> =>
  verify(huella, normalizarContrasena(contrasena));
