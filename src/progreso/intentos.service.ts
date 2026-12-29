import { ConflictException, Injectable } from '@nestjs/common';
import { ConflictoConMotivo } from '../comun/conflicto.js';
import { DatosIncoherentes } from '../comun/datos-incoherentes.js';
import { esDatoRepetido } from '../comun/dato-repetido.js';
import { ContenidosService, type Signo } from '../contenidos/contenidos.service.js';
import type { Prisma, SesionPractica } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { DatosDelIntento } from './intento.js';
import { resultadoDeEscritura, resultadoDePuntos } from './resultado.js';
import {
  finDe,
  INACTIVIDAD,
  MINUTO,
  PRACTICA_TERMINADA,
  SesionesPracticaService,
} from './sesiones-practica.service.js';

/** Cuánto puede pasarse un intento del fin de la práctica o de la hora del servidor. */
const MARGEN = MINUTO;
/** La persona no lo puede corregir: el sitio lo descarta y la práctica sigue. */
const NO_SE_GUARDO = 'No se pudo guardar una respuesta. Puede seguir practicando.';

/**
 * Los intentos de una práctica (RF-23). El sitio ya los evaluó; aquí se comprueba que coincidan con el catálogo
 * y se guardan una sola vez. Cuentan como uso de la práctica en el momento en que ocurrieron, no cuando llegan.
 */
@Injectable()
export class IntentosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly practicas: SesionesPracticaService,
    private readonly contenidos: ContenidosService,
  ) {}

  async guardar(
    practicaId: string,
    personaId: string,
    datos: DatosDelIntento,
  ): Promise<{ esNueva: boolean; id: string }> {
    try {
      const esNueva = await this.prisma.$transaction(
        (tx) => this.guardarCon(tx, practicaId, personaId, datos),
        // Tras esperar un bloqueo, cada consulta ve lo que confirmó la otra transacción.
        { isolationLevel: 'ReadCommitted' },
      );
      return { esNueva, id: datos.id };
    } catch (error) {
      // El mismo identificador llegó a la vez en la práctica de otro estudiante.
      if (esDatoRepetido(error, 'Intento_pkey')) throw new ConflictException(NO_SE_GUARDO);
      throw error;
    }
  }

  /** Dice si es nuevo. Las cuentas bloqueadas ordenan los intentos de un estudiante entre sí y con el cierre. */
  private async guardarCon(
    tx: Prisma.TransactionClient,
    practicaId: string,
    personaId: string,
    datos: DatosDelIntento,
  ): Promise<boolean> {
    const practica = await this.practicas.bloquearLaQueAtiende(tx, practicaId, personaId);
    const ahora = new Date();
    const esperado = await this.contenidos.signo(tx, datos.signoEsperado);
    const elegido =
      'signoElegido' in datos ? await this.contenidos.signo(tx, datos.signoElegido) : undefined;
    const columnas = columnasDe(datos, practicaId, esperado, elegido);

    // Antes de juzgarlo: un reenvío vale aunque la práctica ya haya terminado o el catálogo haya cambiado.
    const guardado = await tx.intento.findUnique({ where: { id: datos.id } });
    if (guardado) {
      const nombres = Object.keys(columnas) as (keyof typeof columnas)[];
      if (nombres.every((nombre) => guardado[nombre] === columnas[nombre])) return false;
      throw new ConflictException(NO_SE_GUARDO);
    }

    const realizadoEn = new Date(practica.fechaInicio.getTime() + datos.desdeInicioMs);
    const tope = await this.topeDe(tx, practica);
    exigirQueCupiera(practica, realizadoEn, tope, ahora);
    const enElModulo =
      esperado !== undefined && (await this.contenidos.ensena(tx, datos.moduloId, esperado.id));
    if (!enElModulo)
      throw incoherente('signoEsperado', 'Este signo no es del módulo que se practica.');
    exigirCoherencia(datos, esperado, elegido);

    await tx.intento.create({
      data: {
        ...columnas,
        id: datos.id,
        estudianteId: practica.estudianteId,
        simboloEsperadoId: esperado.id,
        realizadoEn,
        recibidoEn: ahora,
      },
    });
    await this.contarComoUso(tx, practica, datos, menor(realizadoEn, ahora, tope));
    return true;
  }

  /** Hasta cuándo pudo haber intentos: el cierre de la persona o el inicio de la siguiente práctica. */
  private async topeDe(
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

  /**
   * Un fin estimado avanza hasta el último intento; el que puso una persona no se mueve. El tiempo de cierre
   * solo llena el de la sesión si faltaba, y no toca el perfil: ese lo cambia el tutor.
   */
  private async contarComoUso(
    tx: Prisma.TransactionClient,
    { id, ultimaActividadEn, fechaFin, finEstimado, tiempoCierreS }: SesionPractica,
    datos: DatosDelIntento,
    uso: Date,
  ): Promise<void> {
    await tx.sesionPractica.update({
      where: { id },
      data: {
        ultimaActividadEn: mayor(ultimaActividadEn, uso),
        ...(fechaFin && finEstimado && { fechaFin: mayor(fechaFin, uso) }),
        ...(tiempoCierreS === null &&
          'tiempoCierreS' in datos && { tiempoCierreS: datos.tiempoCierreS }),
      },
    });
  }
}

/** Lo que envió el sitio, como queda en la base. Un reenvío debe coincidir en todo. */
function columnasDe(
  datos: DatosDelIntento,
  sesionId: string,
  esperado: Signo | undefined,
  elegido: Signo | undefined,
) {
  const deReconocimiento = datos.actividad === 'RECONOCIMIENTO_SIGNO';
  const deEscritura = datos.actividad === 'ESCRITURA_SIGNO';
  return {
    sesionId,
    moduloId: datos.moduloId,
    tipoActividad: datos.actividad,
    simboloEsperadoId: esperado?.id,
    mascaraEsperada: datos.mascaraEsperada,
    simboloElegidoId: elegido?.id ?? null,
    mascaraRespuesta: deReconocimiento ? null : datos.mascaraRespuesta,
    resultado: datos.resultado,
    origenEntrada: deReconocimiento ? null : datos.origen,
    orientacionEfectiva: deReconocimiento ? null : datos.orientacion,
    modoEscritura: deEscritura ? datos.modo : null,
    tiempoCierreS: (deEscritura && datos.tiempoCierreS) || null,
    tiempoDesdeInicioMs: datos.desdeInicioMs,
    duracionRespuestaMs: datos.duracionMs,
  };
}

/**
 * Rechaza un intento de después del fin (409) o del futuro (422). La hora sin uso se cuenta hasta el momento del
 * intento: la cola puede llegar tarde.
 */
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

/** El signo, sus puntos y el resultado deben ser los del sistema (ADR-0006, RN-53). */
function exigirCoherencia(
  datos: DatosDelIntento,
  esperado: Signo,
  elegido: Signo | undefined,
): void {
  const dePuntos =
    datos.actividad === 'IDENTIFICACION_PUNTO' || datos.actividad === 'DICTADO_PUNTO';
  if (esperado.esPunto !== dePuntos)
    throw incoherente('signoEsperado', 'Este signo no corresponde a la actividad.');
  if (esperado.mascara !== datos.mascaraEsperada)
    throw incoherente(
      'mascaraEsperada',
      'Los puntos de este signo no coinciden con los del sistema.',
    );
  if (datos.actividad === 'RECONOCIMIENTO_SIGNO' && (!elegido || elegido.esPunto))
    throw incoherente('signoElegido', 'Para reconocer signos, primero hay que presentarlos.');
  if (datos.resultado !== resultadoDe(datos, esperado, elegido))
    throw incoherente('resultado', 'El resultado no coincide con la respuesta.');
}

function resultadoDe(datos: DatosDelIntento, esperado: Signo, elegido: Signo | undefined) {
  switch (datos.actividad) {
    case 'ESCRITURA_SIGNO':
      return resultadoDeEscritura(esperado.mascara, datos.mascaraRespuesta);
    case 'RECONOCIMIENTO_SIGNO':
      return elegido?.id === esperado.id ? 'ACIERTO' : 'ERROR';
    default:
      return resultadoDePuntos(esperado.mascara, datos.mascaraRespuesta);
  }
}

function incoherente(campo: string, mensaje: string): DatosIncoherentes {
  return new DatosIncoherentes(NO_SE_GUARDO, [{ campo, mensaje }]);
}

const mayor = (una: Date, otra: Date) => (una > otra ? una : otra);
const menor = (una: Date, otra: Date, tope: Date | undefined) => {
  const primera = una < otra ? una : otra;
  return tope && tope < primera ? tope : primera;
};
