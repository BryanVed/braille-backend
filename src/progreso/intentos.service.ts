import { ConflictException, Injectable } from '@nestjs/common';
import { esDatoRepetido } from '../comun/dato-repetido.js';
import { ContenidosService, type Signo } from '../contenidos/contenidos.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { anotarAcierto, cuentaParaEscritura, elegibles } from './avance.js';
import type { DatosDelIntento } from './intento.js';
import { resultadoDeEscritura, resultadoDePuntos } from './resultado.js';
import { SesionesPracticaService } from './sesiones-practica.service.js';
import { contarComoUso, incoherente, momentoDe, NO_SE_GUARDO, signoDeOtroModulo } from './uso.js';

/** Con menos signos presentados no hay reconocimiento (RN-33). */
const MINIMO_PARA_RECONOCER = 4;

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

    const { realizadoEn, uso } = await momentoDe(tx, practica, datos.desdeInicioMs, ahora);
    const modulo = await this.contenidos.modulo(tx, datos.moduloId);
    if (!modulo || !esperado || !modulo.signos.some(({ id }) => id === esperado.id))
      throw signoDeOtroModulo('signoEsperado');
    exigirCoherencia(datos, esperado, elegido);
    const { estudianteId } = practica;
    if (elegido) await this.exigirPresentados(tx, estudianteId, modulo.id, esperado, elegido);

    await tx.intento.create({
      data: {
        ...columnas,
        id: datos.id,
        estudianteId,
        simboloEsperadoId: esperado.id,
        realizadoEn,
        recibidoEn: ahora,
      },
    });
    if (cuentaParaEscritura(datos.actividad, datos.resultado))
      await anotarAcierto(tx, modulo, esperado.id, estudianteId, ahora);
    await contarComoUso(tx, practica, uso);
    // El primero en formación llena el tiempo de cierre de la sesión, si faltaba. El perfil lo cambia el tutor.
    if (practica.tiempoCierreS === null && 'tiempoCierreS' in datos)
      await tx.sesionPractica.update({
        where: { id: practicaId },
        data: { tiempoCierreS: datos.tiempoCierreS },
      });
    return true;
  }

  /** El sitio solo ofrece signos presentados y envía las presentaciones antes: en el uso normal no pasa. */
  private async exigirPresentados(
    tx: Prisma.TransactionClient,
    estudianteId: string,
    moduloId: string,
    esperado: Signo,
    elegido: Signo,
  ): Promise<void> {
    const presentados = await elegibles(tx, this.contenidos, estudianteId, moduloId);
    const falta = (campo: string) =>
      incoherente(campo, 'Para reconocer signos, primero hay que presentarlos.');
    if (presentados.size < MINIMO_PARA_RECONOCER || !presentados.has(esperado.id))
      throw falta('signoEsperado');
    if (!presentados.has(elegido.id)) throw falta('signoElegido');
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
    throw incoherente('signoElegido', 'La opción que eligió no corresponde a un signo.');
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
