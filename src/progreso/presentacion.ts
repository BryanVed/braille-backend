import { z } from 'zod';
import { milisegundos, signo } from './intento.js';

/** Un signo que ya se presentó (RN-32). */
export const esquemaPresentacion = z
  .strictObject({
    moduloId: z.uuid().toLowerCase().meta({ description: 'El módulo que se practica.' }),
    signo: signo.meta({ description: 'Como está en el catálogo: `d` o `punto-3`.' }),
    desdeInicioMs: milisegundos.meta({
      description:
        'Cuándo terminó de presentarse, en milisegundos desde el inicio de la práctica. Se mide como en los ' +
        'intentos.',
    }),
  })
  .meta({ id: 'DatosDeLaPresentacion' });
export type DatosDeLaPresentacion = z.infer<typeof esquemaPresentacion>;
