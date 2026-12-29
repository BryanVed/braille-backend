import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import type { SesionVigente } from '../comun/acceso.js';
import { ConflictoConMotivo } from '../comun/conflicto.js';
import { esDatoRepetido } from '../comun/dato-repetido.js';
import { ContenidosService } from '../contenidos/contenidos.service.js';
import type {
  FinalidadSesion,
  ModoNarracion,
  Prisma,
  SesionPractica,
} from '../generated/prisma/client.js';
import {
  campoEstudianteId,
  campoGrupoId,
  esAdministrador,
  ESTUDIANTE_NO_ENCONTRADO,
  GruposService,
} from '../grupos/grupos.service.js';
import {
  IdentidadService,
  type Estudiante,
  type PreferenciasDePractica,
} from '../identidad/identidad.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { avanceDe, type AvanceDeModulo } from './avance.js';
import { CodigosDeSesion } from './codigos-de-sesion.js';

export const MINUTO = 60_000;
/** Sin actividad durante este tiempo, la práctica terminó para todos. */
export const INACTIVIDAD = 60 * MINUTO;
/** El sitio avisa cada 5 minutos. Con uno de margen, una actividad de este tiempo dice que seguía en uso. */
const RECIENTE = 6 * MINUTO;
/** Lo que admite la columna. */
const MAXIMO_DE_DESCONEXIONES = 32_767;

const NO_SE_ABRIO =
  'No se pudo abrir la práctica. Vuelva a la lista de estudiantes e inténtelo otra vez.';
export const PRACTICA_TERMINADA =
  'Esta práctica ya terminó. Vuelva a la lista de estudiantes y abra una práctica nueva.';
const NO_DISPONIBLE = 'Esta práctica ya no está disponible. Vuelva a la lista de estudiantes.';
const NO_PUEDE_ACOMPANAR =
  'Esa persona no puede acompañar la práctica. Elija a un tutor de la lista.';
const TIEMPO_INVALIDO = 'Escriba el tiempo de cierre en segundos, sin decimales, de 1 a 30.';

/** En minúsculas, como lo devuelve la base. */
export const campoPracticaId = z.uuid({ error: NO_DISPONIBLE }).toLowerCase();

const campoModoNarracion = z.enum(['LECTOR_PANTALLA', 'VOZ_SITIO'], {
  error: 'Elija cómo quiere oír el sitio: con su lector de pantalla o con la voz del sitio.',
});

export const esquemaApertura = z
  .strictObject({
    id: z.uuid({ error: NO_SE_ABRIO }).toLowerCase().meta({
      description: 'Lo genera el sitio. Repetir la petición con el mismo no abre otra sesión.',
    }),
    estudianteId: campoEstudianteId,
    modoNarracion: campoModoNarracion.meta({
      description: 'El que usa el sitio ahora. Rige si el estudiante no tiene uno guardado.',
    }),
    finalidad: z
      .enum(['ORDINARIA', 'PRUEBA'], {
        error: 'Elija si es una práctica ordinaria o una sesión de prueba.',
      })
      .optional()
      .meta({
        description:
          'Si falta, es ordinaria. La ordinaria la abre un tutor; la de prueba, un administrador.',
      }),
    grupoId: campoGrupoId.optional().meta({
      description:
        'Solo hace falta si el estudiante está en varios grupos del tutor. Una prueba no lo lleva.',
    }),
    tutorAcompananteId: z.uuid({ error: NO_PUEDE_ACOMPANAR }).toLowerCase().optional().meta({
      description: 'El tutor que acompaña una sesión de prueba. Una ordinaria no lo lleva.',
    }),
    cerrarAbierta: z.boolean().optional().meta({
      description: 'Confirma que se cierra la práctica que otra persona tiene abierta.',
    }),
  })
  .superRefine(({ finalidad, grupoId, tutorAcompananteId }, contexto) => {
    const sobra = (campo: string, message: string) =>
      contexto.addIssue({ code: 'custom', path: [campo], message });
    if (finalidad === 'PRUEBA') {
      if (grupoId) {
        sobra(
          'grupoId',
          'Una sesión de prueba no lleva grupo. Quite el grupo e inténtelo otra vez.',
        );
      }
    } else if (tutorAcompananteId) {
      sobra(
        'tutorAcompananteId',
        'Una práctica ordinaria no lleva tutor acompañante. Quítelo e inténtelo otra vez.',
      );
    }
  })
  .meta({ id: 'DatosDeApertura' });
export type DatosDeApertura = z.infer<typeof esquemaApertura>;

export const esquemaDesconexiones = z
  .strictObject({
    total: z.int().min(0).max(MAXIMO_DE_DESCONEXIONES).meta({
      description: 'Cuántas van en toda la sesión, no cuántas hubo desde el último aviso.',
    }),
  })
  .meta({ id: 'TotalDeDesconexiones' });
export type TotalDeDesconexiones = z.infer<typeof esquemaDesconexiones>;

export const esquemaAjustes = z
  .strictObject({
    tiempoCierreS: z
      .int({ error: TIEMPO_INVALIDO })
      .min(1, { error: TIEMPO_INVALIDO })
      .max(30, { error: TIEMPO_INVALIDO })
      .optional()
      .meta({ description: 'Queda en la sesión y en el perfil del estudiante.' }),
    modoNarracion: campoModoNarracion.optional().meta({
      description: 'Cambia solo en esta sesión.',
    }),
  })
  .refine((ajustes) => Object.keys(ajustes).length > 0, {
    error: 'Faltan los datos o no tienen el formato esperado. Revíselos e intente de nuevo.',
  })
  .meta({ id: 'AjustesDeLaPractica', minProperties: 1 });
export type AjustesDeLaPractica = z.infer<typeof esquemaAjustes>;

interface ConNombre {
  id: string;
  nombre: string;
}

export interface Practica {
  id: string;
  codigo: string;
  finalidad: FinalidadSesion;
  estudiante: ConNombre;
  grupo?: ConNombre;
  metodologia: ConNombre;
  preferencias: PreferenciasDePractica & { modoNarracion: ModoNarracion };
  desconexiones: number;
  inicio: Date;
  transcurridoMs: number;
  terminada: boolean;
  avance: AvanceDeModulo[];
}

/**
 * Sesiones guiadas (RF-45, RF-39a): las ordinarias las abre un tutor y las de prueba, un administrador. Toda
 * operación que cambia una bloquea antes la cuenta del estudiante y la de quien la abrió: así no ocurre a la vez
 * que otra, ni que la pérdida del estudiante o del rol (ADR-0022, sección 4).
 */
@Injectable()
export class SesionesPracticaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identidad: IdentidadService,
    private readonly contenidos: ContenidosService,
    private readonly grupos: GruposService,
    private readonly codigos: CodigosDeSesion,
  ) {}

  /** Abre una práctica. Si la petición es la repetición de otra, devuelve la que ya se abrió. */
  async abrir(
    datos: DatosDeApertura,
    sesion: SesionVigente,
  ): Promise<{ esNueva: boolean; practica: Practica }> {
    exigirElRolDe(datos.finalidad, sesion);
    try {
      return await this.codigos.conCodigoNuevo((codigo) =>
        this.enTransaccion((tx) => this.abrirCon(tx, codigo, datos, sesion)),
      );
    } catch (error) {
      // Otra persona usó el mismo identificador al mismo tiempo, con otro estudiante.
      if (esDatoRepetido(error, 'SesionPractica_pkey')) throw new ConflictException(NO_SE_ABRIO);
      throw error;
    }
  }

  private async abrirCon(
    tx: Prisma.TransactionClient,
    codigoSesion: string,
    datos: DatosDeApertura,
    sesion: SesionVigente,
  ) {
    const { id, estudianteId, modoNarracion, grupoId, tutorAcompananteId } = datos;
    const finalidad = datos.finalidad ?? 'ORDINARIA';
    const personaId = sesion.usuario.id;
    // También quien abre y quien acompaña: guardar la sesión bloquea sus filas.
    await this.identidad.bloquear(tx, [
      estudianteId,
      personaId,
      ...(tutorAcompananteId ? [tutorAcompananteId] : []),
    ]);
    const ahora = new Date();
    const repetida = await tx.sesionPractica.findUnique({ where: { id } });

    if (repetida?.abiertaPorId === personaId && repetida.estudianteId === estudianteId) {
      const estudiante = await this.estudianteDe(tx, repetida);
      if (!estudiante) throw new NotFoundException(ESTUDIANTE_NO_ENCONTRADO);
      const esLaMisma =
        repetida.finalidad === finalidad &&
        repetida.tutorAcompananteId === (tutorAcompananteId ?? null) &&
        // Sin grupo en la petición vale el que se dedujo la primera vez.
        (!grupoId || repetida.grupoId === grupoId);
      if (!esLaMisma || finDe(repetida, ahora)) throw new ConflictException(NO_SE_ABRIO);
      return {
        esNueva: false,
        practica: await this.describir(tx, repetida, estudiante, ahora),
      };
    }

    const estudiante =
      finalidad === 'PRUEBA'
        ? await this.exigirCuentaDePrueba(tx, estudianteId)
        : await this.exigirQueLoAtiende(tx, estudianteId, sesion);
    if (repetida) throw new ConflictException(NO_SE_ABRIO);
    if (tutorAcompananteId) await this.exigirQueAcompane(tx, tutorAcompananteId, estudianteId);

    const grupo =
      finalidad === 'PRUEBA'
        ? undefined
        : await this.grupos.grupoQueRige(tx, estudianteId, personaId, grupoId);
    const metodologiaId =
      grupo?.metodologiaId ?? (await this.contenidos.metodologiaPredeterminada(tx));
    const preferencias = await this.identidad.preferenciasDePractica(tx, estudianteId);
    // Antes de guardar la nueva: `uq_sesion_abierta` solo admite una.
    await this.cerrarLaAbierta(tx, datos, personaId, ahora);
    const nueva = await tx.sesionPractica.create({
      data: {
        id,
        codigoSesion,
        estudianteId,
        tipo: 'GUIADA',
        finalidad,
        abiertaPorId: personaId,
        tutorAcompananteId,
        metodologiaId,
        grupoId: grupo?.id,
        modoNarracionSesion: preferencias.modoNarracion ?? modoNarracion,
        fechaInicio: ahora,
        ultimaActividadEn: ahora,
      },
    });
    return { esNueva: true, practica: await this.describir(tx, nueva, estudiante, ahora) };
  }

  /** La práctica, para seguir después de recargar la página. No cambia nada, aunque ya haya terminado. */
  async ver(id: string, personaId: string): Promise<Practica> {
    const leer = async (tx: Prisma.TransactionClient) => {
      const practica = await tx.sesionPractica.findFirst({
        where: { id, abiertaPorId: personaId },
      });
      const estudiante = practica && (await this.estudianteDe(tx, practica));
      if (!estudiante) throw new NotFoundException(NO_DISPONIBLE);
      return this.describir(tx, practica, estudiante, new Date());
    };
    // Un solo instante: quien acaba de perder al estudiante no recibe un nombre posterior.
    return this.prisma.$transaction(leer, { isolationLevel: 'RepeatableRead' });
  }

  /** Anota que hubo uso. Una práctica que ya terminó no se reabre. */
  async registrarActividad(id: string, personaId: string): Promise<void> {
    await this.enTransaccion(async (tx) => {
      const practica = await this.bloquearLaQueAtiende(tx, id, personaId);
      const ahora = new Date();
      exigirQueSiga(practica, ahora);
      // La hora nunca retrocede.
      await tx.sesionPractica.updateMany({
        where: { id, ultimaActividadEn: { lt: ahora } },
        data: { ultimaActividadEn: ahora },
      });
    });
  }

  /**
   * Anota cuántas desconexiones del dispositivo van en la sesión. Queda el mayor de los totales: un aviso
   * repetido o que llega tarde no suma. Vale también si ya terminó, porque ocurrieron durante la práctica.
   */
  async registrarDesconexiones(id: string, personaId: string, total: number): Promise<void> {
    await this.enTransaccion(async (tx) => {
      await this.bloquearLaQueAtiende(tx, id, personaId);
      await tx.sesionPractica.updateMany({
        where: { id, desconexiones: { lt: total } },
        data: { desconexiones: total },
      });
    });
  }

  /** Cambia el tiempo de cierre, también en el perfil (RN-49), o el modo de narración, solo en la sesión. */
  async ajustar(
    id: string,
    personaId: string,
    { tiempoCierreS, modoNarracion }: AjustesDeLaPractica,
  ): Promise<void> {
    await this.enTransaccion(async (tx) => {
      const practica = await this.bloquearLaQueAtiende(tx, id, personaId);
      exigirQueSiga(practica, new Date());
      await tx.sesionPractica.update({
        where: { id },
        data: { tiempoCierreS, modoNarracionSesion: modoNarracion },
      });
      if (tiempoCierreS !== undefined) {
        await this.identidad.cambiarTiempoDeCierre(tx, practica.estudianteId, tiempoCierreS);
      }
    });
  }

  /**
   * Quien la abrió siempre puede cerrarla, aunque ya no pueda seguir en ella: cerrar no entrega datos. Repetirlo
   * no cambia nada. Tras una hora sin actividad ya había terminado, y el cierre no la alarga.
   */
  async cerrar(id: string, personaId: string): Promise<void> {
    await this.enTransaccion(async (tx) => {
      const practica = await this.bloquearPractica(tx, id, personaId);
      if (practica.fechaFin) return;
      const ahora = new Date();
      const fin = finDe(practica, ahora);
      await tx.sesionPractica.update({
        where: { id },
        data: { fechaFin: fin ?? ahora, finEstimado: fin !== undefined },
      });
    });
  }

  /**
   * Cierra la práctica abierta del estudiante, si la hay, para abrir otra (RN-47). Si es de otra persona que
   * todavía puede seguir en ella, exige confirmarlo. La cuenta de esa persona no está bloqueada: si pierde el rol a
   * la vez, a lo sumo se pide confirmar de más.
   */
  private async cerrarLaAbierta(
    tx: Prisma.TransactionClient,
    { estudianteId, cerrarAbierta }: DatosDeApertura,
    personaId: string,
    ahora: Date,
  ): Promise<void> {
    const abierta = await tx.sesionPractica.findFirst({ where: { estudianteId, fechaFin: null } });
    if (!abierta) return;
    const { id, abiertaPorId, ultimaActividadEn } = abierta;
    if (
      !cerrarAbierta &&
      !finDe(abierta, ahora) &&
      abiertaPorId !== personaId &&
      (await this.puedeSeguir(tx, abierta))
    ) {
      throw new ConflictoConMotivo(
        'PRACTICA_ABIERTA',
        'La práctica de este estudiante ya está abierta en otro lugar. Si quiere continuar aquí, confírmelo ' +
          'y la otra se cerrará. Si no, vuelva a la lista de estudiantes.',
      );
    }
    const seguiaEnUso = ahora.getTime() - ultimaActividadEn.getTime() <= RECIENTE;
    await tx.sesionPractica.update({
      where: { id },
      data: { fechaFin: seguiaEnUso ? ahora : ultimaActividadEn, finEstimado: true },
    });
  }

  /** El estudiante, si es de este tutor y tiene la cuenta activa. Su cuenta ya debe estar bloqueada. */
  private async exigirQueLoAtiende(
    tx: Prisma.TransactionClient,
    estudianteId: string,
    sesion: SesionVigente,
  ): Promise<Estudiante> {
    const [estudiante] = await this.identidad.estudiantes([estudianteId], new Date(), tx);
    if (!estudiante) throw new NotFoundException(ESTUDIANTE_NO_ENCONTRADO);
    if (!(await this.grupos.esPropio(tx, estudianteId, sesion.usuario.id))) {
      throw rechazoDeAjeno(estudiante, sesion);
    }
    if (estudiante.estado === 'REGISTRO_PREVIO') {
      throw new ConflictException(
        'El estudiante todavía no tiene la cuenta activa. Actívela primero.',
      );
    }
    return estudiante;
  }

  /** La cuenta de prueba con la que se abre una sesión de prueba (RN-44). */
  private async exigirCuentaDePrueba(
    tx: Prisma.TransactionClient,
    estudianteId: string,
  ): Promise<Estudiante> {
    const [estudiante] = await this.identidad.estudiantes([estudianteId], new Date(), tx);
    if (!estudiante) throw new NotFoundException(ESTUDIANTE_NO_ENCONTRADO);
    if (!estudiante.esCuentaDePrueba) {
      throw new ConflictException(
        'Una sesión de prueba solo se abre con una cuenta de prueba. Elija una de la lista.',
      );
    }
    return estudiante;
  }

  /** La base no impide que acompañe el mismo estudiante. Su cuenta ya debe estar bloqueada. */
  private async exigirQueAcompane(
    tx: Prisma.TransactionClient,
    acompananteId: string,
    estudianteId: string,
  ): Promise<void> {
    if (
      acompananteId === estudianteId ||
      !(await this.identidad.esTutorActivo(tx, acompananteId))
    ) {
      throw new ConflictException(NO_PUEDE_ACOMPANAR);
    }
  }

  /** La práctica que abrió esta persona, si todavía puede seguir en ella. Bloquea las dos cuentas. */
  async bloquearLaQueAtiende(
    tx: Prisma.TransactionClient,
    id: string,
    personaId: string,
  ): Promise<SesionPractica> {
    const practica = await this.bloquearPractica(tx, id, personaId);
    if (!(await this.estudianteDe(tx, practica))) throw new NotFoundException(NO_DISPONIBLE);
    return practica;
  }

  /** La práctica que abrió esta persona, con su cuenta y la del estudiante bloqueadas. */
  private async bloquearPractica(
    tx: Prisma.TransactionClient,
    id: string,
    personaId: string,
  ): Promise<SesionPractica> {
    const suya = await tx.sesionPractica.findFirst({
      where: { id, abiertaPorId: personaId },
      select: { estudianteId: true },
    });
    if (!suya) throw new NotFoundException(NO_DISPONIBLE);
    // También la de quien la abrió: así no pierde el rol mientras tanto.
    await this.identidad.bloquear(tx, [suya.estudianteId, personaId]);
    // Otra vez: pudo cambiar mientras se esperaba el bloqueo.
    return tx.sesionPractica.findUniqueOrThrow({ where: { id } });
  }

  /** El estudiante de la práctica, o nada si quien la abrió ya no puede seguir o la cuenta está suprimida. */
  private async estudianteDe(
    tx: Prisma.TransactionClient,
    practica: SesionPractica,
  ): Promise<Estudiante | undefined> {
    if (!(await this.puedeSeguir(tx, practica))) return undefined;
    const [estudiante] = await this.identidad.estudiantes([practica.estudianteId], new Date(), tx);
    return estudiante;
  }

  /**
   * Si quien abrió la práctica conserva lo que le permitió abrirla: en una de prueba, ser administrador
   * (RN-44); en una ordinaria, ser tutor y tener al estudiante (RN-02). `@Roles` no basta: deja pasar a quien
   * tenía los dos roles y perdió uno. Las de investigación y las autónomas necesitarán su propia regla.
   */
  private async puedeSeguir(
    tx: Prisma.TransactionClient,
    { finalidad, estudianteId, abiertaPorId }: SesionPractica,
  ): Promise<boolean> {
    if (finalidad === 'PRUEBA') return this.identidad.esAdministradorActivo(tx, abiertaPorId);
    return (
      (await this.identidad.esTutorActivo(tx, abiertaPorId)) &&
      (await this.grupos.esPropio(tx, estudianteId, abiertaPorId))
    );
  }

  private async describir(
    tx: Prisma.TransactionClient,
    practica: SesionPractica,
    { id, nombre }: Estudiante,
    ahora: Date,
  ): Promise<Practica> {
    const { grupoId, metodologiaId, fechaInicio, modoNarracionSesion } = practica;
    const fin = finDe(practica, ahora);
    const preferencias = await this.identidad.preferenciasDePractica(tx, id);
    return {
      id: practica.id,
      codigo: practica.codigoSesion,
      finalidad: practica.finalidad,
      estudiante: { id, nombre },
      ...(grupoId && {
        grupo: { id: grupoId, nombre: await this.grupos.nombreDeGrupo(tx, grupoId) },
      }),
      metodologia: {
        id: metodologiaId,
        nombre: await this.contenidos.nombreDeMetodologia(tx, metodologiaId),
      },
      preferencias: { ...preferencias, modoNarracion: modoNarracionSesion },
      desconexiones: practica.desconexiones,
      inicio: fechaInicio,
      transcurridoMs: (fin ?? ahora).getTime() - fechaInicio.getTime(),
      terminada: fin !== undefined,
      // El de hoy, aunque la práctica haya terminado.
      avance: await avanceDe(tx, this.contenidos, id, metodologiaId),
    };
  }

  /** Tras esperar un bloqueo, cada consulta ve lo que confirmó la otra transacción. */
  private enTransaccion<T>(trabajo: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(trabajo, { isolationLevel: 'ReadCommitted' });
  }
}

/** Cuándo terminó, o nada si sigue. Sin un cierre, termina en su última actividad al cumplirse una hora. */
export function finDe(
  { fechaFin, ultimaActividadEn }: Pick<SesionPractica, 'fechaFin' | 'ultimaActividadEn'>,
  ahora: Date,
): Date | undefined {
  if (fechaFin) return fechaFin;
  return ahora.getTime() - ultimaActividadEn.getTime() >= INACTIVIDAD
    ? ultimaActividadEn
    : undefined;
}

function exigirQueSiga(practica: SesionPractica, ahora: Date): void {
  if (finDe(practica, ahora)) {
    throw new ConflictException(PRACTICA_TERMINADA);
  }
}

/** La finalidad decide cómo actúa quien tiene los dos roles (RF-45, RN-41, RN-44). */
function exigirElRolDe(finalidad: DatosDeApertura['finalidad'], { roles }: SesionVigente): void {
  if (finalidad === 'PRUEBA') {
    if (esAdministrador(roles)) return;
    throw new ForbiddenException(
      'Solo un administrador puede abrir una sesión de prueba o indicar un tutor acompañante. Abra una ' +
        'práctica ordinaria sin acompañante.',
    );
  }
  if (!roles.includes('TUTOR')) {
    throw new ForbiddenException(
      'Solo el tutor del estudiante puede abrir una práctica ordinaria. Si quiere probar el sistema, elija ' +
        'una cuenta de prueba y abra una sesión de prueba.',
    );
  }
}

/** Un administrador ve a todos los estudiantes en su lista: a él se le dice el motivo. */
function rechazoDeAjeno({ id, esCuentaDePrueba }: Estudiante, { usuario, roles }: SesionVigente) {
  if (!esAdministrador(roles)) return new NotFoundException(ESTUDIANTE_NO_ENCONTRADO);
  if (esCuentaDePrueba) {
    return new ConflictException(
      'Es una cuenta de prueba. Abra la práctica como sesión de prueba.',
    );
  }
  if (id === usuario.id) {
    return new ConflictException(
      'No puede abrir su propia práctica como tutor. Elija a otro estudiante de la lista.',
    );
  }
  return new ConflictException(
    'Ese estudiante no está a su cargo. Asígnese primero como su tutor y después abra la práctica.',
  );
}
