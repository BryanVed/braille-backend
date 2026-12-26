import type { INestApplication } from '@nestjs/common';
import { accesoDe } from '../../src/comun/acceso.js';
import { metodoDe, operacionesDe } from './operaciones.js';

/** Operaciones que no declaran `@Roles` ni `@Publica`, o que declaran los dos (RF-29). */
export function operacionesSinAcceso(app: INestApplication): string[] {
  return operacionesDe(app)
    .filter(({ controlador, metodo }) => !accesoDe(metodoDe(controlador, metodo)))
    .map(({ nombre }) => nombre);
}
