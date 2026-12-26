import type { INestApplication } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/internal';
import { MetadataScanner, ModulesContainer } from '@nestjs/core';

export interface Operacion {
  /** `Controlador.metodo` */
  nombre: string;
  controlador: { name: string; prototype: object };
  metodo: string;
}

/** Todas las operaciones de la API: los métodos de controlador que atienden una ruta. */
export function operacionesDe(app: INestApplication): Operacion[] {
  const metodosDe = new MetadataScanner();
  return [...app.get(ModulesContainer).values()].flatMap((modulo) =>
    [...modulo.controllers.values()].flatMap(({ metatype }) => {
      if (typeof metatype !== 'function') return [];
      const controlador = metatype as Operacion['controlador'];
      return metodosDe
        .getAllMethodNames(controlador.prototype)
        .filter((metodo) => Reflect.hasMetadata(METHOD_METADATA, metodoDe(controlador, metodo)))
        .map((metodo) => ({ nombre: `${controlador.name}.${metodo}`, controlador, metodo }));
    }),
  );
}

/** Función sobre la que los decoradores guardan sus metadatos. */
export const metodoDe = ({ prototype }: Operacion['controlador'], metodo: string): object =>
  (prototype as Record<string, object>)[metodo]!;
