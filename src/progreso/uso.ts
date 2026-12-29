import { ConflictoConMotivo } from '../comun/conflicto.js';
import { DatosIncoherentes } from '../comun/datos-incoherentes.js';
import type { Prisma, SesionPractica } from '../generated/prisma/client.js';
import { finDe, INACTIVIDAD, MINUTO, PRACTICA_TERMINADA } from './sesiones-practica.service.js';

/** Cuánto puede pasarse una respuesta del fin de la práctica o de la hora del servidor. */
const MARGEN = MINUTO;
/** La persona no lo puede corregir: el sitio lo descarta y la práctica sigue. */
export const NO_SE_GUARDO = 'No se pudo guardar una respuesta. Puede seguir practicando.';

/** Cuándo ocurrió una respuesta o una presentación, y hasta cuándo cuenta como uso de la práctica. */
export interface Momento {
  realizadoEn: Date;
  uso: Date;
}

/**
 * El momento de algo que envía la cola del sitio, que puede llegar tarde. Lo rechaza si es de después del fin
 * (409) o del futuro (422). La práctica ya debe estar bloqueada.
 */
export async function momentoDe(
  tx: Prisma.TransactionClient,
  practica: SesionPractica,
  desdeInicioMs: number,
  ahora: Date,
): Promise<Momento> {
  const realizadoEn = new Date(practica.fechaInicio.getTime() + desdeInicioMs);
  const tope = await topeDe(tx, practica);
  exigirQueCupiera(practica, realizadoEn, tope, ahora);
  return { realizadoEn, uso: menor(realizadoEn, ahora, tope) };
}

/** Un fin estimado avanza hasta el último uso; el que puso una persona no se mueve. */
export async function contarComoUso(
  tx: Prisma.TransactionClient,
  { id, ultimaActividadEn, fechaFin, finEstimado }: SesionPractica,
  uso: Date,
): Promise<void> {
  await tx.sesionPractica.update({
    where: { id },
    data: {
      ultimaActividadEn: mayor(ultimaActividadEn, uso),
      ...(fechaFin && finEstimado && { fechaFin: mayor(fechaFin, uso) }),
    },
  });
}

export function incoherente(campo: string, mensaje: string): DatosIncoherentes {
  return new DatosIncoherentes(NO_SE_GUARDO, [{ campo, mensaje }]);
}

export const signoDeOtroModulo = (campo: string) =>
  incoherente(campo, 'Este signo no es del módulo que se practica.');

/** Hasta cuándo pudo haber respuestas: el cierre de la persona o el inicio de la siguiente práctica. */
async function topeDe(
  tx: Prisma.TransactionClient,
  { estudianteId, fechaInicio, fechaFin, finEstimado }: SesionPractica,
): Promise<Date | undefined> {
  if (fechaFin && !finEstimado) return fechaFin;
  const siguiente = await tx.sesionPractica.findFirst({
    where: { estudianteId, fechaInicio: { gt: fechaInicio } },
    orderBy: { fechaInicio: 'asc' },
    select: { fechaInicio: true },
  });
  return siguiente?.fechaInicio;
}

/** La hora sin uso se cuenta hasta el momento de la respuesta: la cola puede llegar tarde. */
function exigirQueCupiera(
  practica: SesionPractica,
  realizadoEn: Date,
  tope: Date | undefined,
  ahora: Date,
): void {
  const realizado = realizadoEn.getTime();
  const esFuturo = realizado > ahora.getTime() + MARGEN;
  const trasUnaHoraSinUso = realizado - practica.ultimaActividadEn.getTime() >= INACTIVIDAD;
  // En una práctica que sigue, una hora de más en el futuro es un tiempo mal calculado, no una pausa.
  const terminoSola = trasUnaHoraSinUso && !(esFuturo && !finDe(practica, ahora));
  if ((tope && realizado > tope.getTime() + MARGEN) || terminoSola)
    throw new ConflictoConMotivo('PRACTICA_TERMINADA', PRACTICA_TERMINADA);
  if (esFuturo) throw incoherente('desdeInicioMs', 'El tiempo de la respuesta no es válido.');
}

const mayor = (una: Date, otra: Date) => (una > otra ? una : otra);
const menor = (una: Date, otra: Date, tope: Date | undefined) => {
  const primera = una < otra ? una : otra;
  return tope && tope < primera ? tope : primera;
};
