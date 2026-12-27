import { ServiceUnavailableException } from '@nestjs/common';
import type { Configuracion } from '../config/configuracion.js';

/** Con esto empieza la versión de todo texto ficticio. Una autorización así no vale en producción. */
export const VERSION_FICTICIA = 'ficticia';

export interface AutorizacionDatos {
  version: string;
  texto: string;
  /** El texto ficticio solo sirve en desarrollo y en las pruebas: en producción no se crean cuentas con él. */
  esFicticia: boolean;
}

/**
 * Autorización de tratamiento de datos personales que acepta el titular: tutores, administradores y
 * estudiantes adultos (RNF-05, RN-14). El equipo todavía no entrega el texto definitivo. Al cambiar el
 * texto, cambia también la versión, que tiene 20 caracteres como máximo.
 */
export const AUTORIZACION_DATOS: AutorizacionDatos = {
  version: 'ficticia-1',
  texto:
    'TEXTO FICTICIO, SOLO PARA PRUEBAS. No es una autorización real y no tiene efectos legales. ' +
    'Aquí irá la autorización de tratamiento de datos personales del proyecto.',
  esFicticia: true,
};

/** La que firma el acudiente de un menor de edad (RN-05). Su versión no sirve para la del titular. */
export const AUTORIZACION_ACUDIENTE: AutorizacionDatos = {
  version: 'ficticia-acudiente-1',
  texto:
    'TEXTO FICTICIO, SOLO PARA PRUEBAS. No es una autorización real y no tiene efectos legales. ' +
    'Aquí irá la autorización que da el acudiente para tratar los datos personales del menor.',
  esFicticia: true,
};

/** Impide crear cuentas en producción mientras falte el texto definitivo del titular. */
export function exigirTextoDefinitivo(configuracion: Configuracion): void {
  exigir(
    AUTORIZACION_DATOS,
    'Todavía no se pueden crear cuentas: falta el texto definitivo de la autorización de ' +
      'datos. No se creó la cuenta.',
    configuracion,
  );
}

/** Lo mismo con el del acudiente. El registro previo no lo necesita: no tiene datos del menor. */
export function exigirTextoDelAcudiente(configuracion: Configuracion): void {
  exigir(
    AUTORIZACION_ACUDIENTE,
    'Todavía no se puede registrar la autorización: falta el texto definitivo. No se guardó nada.',
    configuracion,
  );
}

function exigir({ esFicticia }: AutorizacionDatos, siFalta: string, { entorno }: Configuracion) {
  if (entorno === 'production' && esFicticia) throw new ServiceUnavailableException(siFalta);
}
