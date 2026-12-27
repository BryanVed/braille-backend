export interface AutorizacionDatos {
  version: string;
  texto: string;
  /** El texto ficticio solo sirve en desarrollo y en las pruebas: en producción no se crean cuentas con él. */
  esFicticia: boolean;
}

/**
 * Autorización de tratamiento de datos personales que aceptan tutores y administradores (RNF-05, RN-14).
 * El equipo todavía no entrega el texto definitivo. Al cambiar el texto, cambia también la versión, que
 * tiene 20 caracteres como máximo.
 */
export const AUTORIZACION_DATOS: AutorizacionDatos = {
  version: 'ficticia-1',
  texto:
    'TEXTO FICTICIO, SOLO PARA PRUEBAS. No es una autorización real y no tiene efectos legales. ' +
    'Aquí irá la autorización de tratamiento de datos personales del proyecto.',
  esFicticia: true,
};
