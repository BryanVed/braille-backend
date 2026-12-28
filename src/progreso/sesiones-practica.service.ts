import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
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
import { CodigosDeSesion } from './codigos-de-sesion.js';

const MINUTO = 60_000;
/** Sin actividad durante este tiempo, la práctica terminó para todos. */
const INACTIVIDAD = 60 * MINUTO;
/** El sitio avisa cada 5 minutos. Con uno de margen, una actividad de este tiempo dice que seguía en uso. */
const RECIENTE = 6 * MINUTO;

const NO_SE_ABRIO =
  'No se pudo abrir la práctica. Vuelva a la lista de estudiantes e inténtelo otra vez.';
const NO_DISPONIBLE = 'Esta práctica ya no está disponible. Vuelva a la lista de estudiantes.';

/** En minúsculas, como lo devuelve la base. */
export const campoPracticaId = z.uuid({ error: NO_DISPONIBLE }).toLowerCase();

export const esquemaApertura = z
  .strictObject({
    id: z.uuid({ error: NO_SE_ABRIO }).toLowerCase().meta({
      description: 'Lo genera el sitio. Repetir la petición con el mismo no abre otra sesión.',
    }),
    estudianteId: campoEstudianteId,
    modoNarracion: z
      .enum(['LECTOR_PANTALLA', 'VOZ_SITIO'], {
        error: 'Elija cómo quiere oír el sitio: con su lector de pantalla o con la voz del sitio.',
      })
      .meta({
        description: 'El que usa el sitio ahora. Rige si el estudiante no tiene uno guardado.',
      }),
    grupoId: campoGrupoId.optional().meta({
      description: 'Solo hace falta si el estudiante está en varios grupos del tutor.',
    }),
    cerrarAbierta: z.boolean().optional().meta({
      description: 'Confirma que se cierra la práctica que otra persona tiene abierta.',
    }),
  })
  .meta({ id: 'DatosDeApertura' });
export type DatosDeApertura = z.infer<typeof esquemaApertura>;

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
}

/**
 * Sesiones guiadas que abre un tutor (RF-45, RF-39a). Toda operación que cambia una bloquea antes la cuenta
 * del estudiante: así no ocurre a la vez que otra, ni que la pérdida del estudiante (ADR-0022, sección 4).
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

  /** Abre una práctica ordinaria. Si la petición es la repetición de otra, devuelve la que ya se abrió. */
  async abrir(
    datos: DatosDeApertura,
    sesion: SesionVigente,
  ): Promise<{ esNueva: boolean; practica: Practica }> {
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
    { id, estudianteId, modoNarracion, grupoId, cerrarAbierta }: DatosDeApertura,
    sesion: SesionVigente,
  ) {
    const tutorId = sesion.usuario.id;
    // También quien abre: guardar la sesión bloquea su fila.
    await this.identidad.bloquear(tx, [estudianteId, tutorId]);
    const ahora = new Date();
    const repetida = await tx.sesionPractica.findUnique({ where: { id } });
    if (
      repetida?.abiertaPorId === tutorId &&
      repetida.estudianteId === estudianteId &&
      !(await this.grupos.esPropio(tx, estudianteId, tutorId))
    ) {
      throw new NotFoundException(ESTUDIANTE_NO_ENCONTRADO);
    }
    const estudiante = await this.exigirQueLoAtiende(tx, estudianteId, sesion);

    if (repetida) {
      // Sin grupo en la petición vale el que se dedujo la primera vez.
      const esLaMisma =
        repetida.abiertaPorId === tutorId &&
        repetida.estudianteId === estudianteId &&
        (!grupoId || repetida.grupoId === grupoId);
      if (!esLaMisma || finDe(repetida, ahora)) throw new ConflictException(NO_SE_ABRIO);
      return {
        esNueva: false,
        practica: await this.describir(tx, repetida, estudiante, ahora),
      };
    }

    const grupo = await this.grupos.grupoQueRige(tx, estudianteId, tutorId, grupoId);
    const metodologiaId =
      grupo?.metodologiaId ?? (await this.contenidos.metodologiaPredeterminada(tx));
    const preferencias = await this.identidad.preferenciasDePractica(tx, estudianteId);
    // Antes de guardar la nueva: `uq_sesion_abierta` solo admite una.
    await this.cerrarLaAbierta(tx, estudianteId, tutorId, cerrarAbierta, ahora);
    const nueva = await tx.sesionPractica.create({
      data: {
        id,
        codigoSesion,
        estudianteId,
        tipo: 'GUIADA',
        abiertaPorId: tutorId,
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
  async ver(id: string, tutorId: string): Promise<Practica> {
    const leer = async (tx: Prisma.TransactionClient) => {
      const practica = await tx.sesionPractica.findFirst({ where: { id, abiertaPorId: tutorId } });
      const estudiante = practica && (await this.estudianteDe(tx, practica));
      if (!estudiante) throw new NotFoundException(NO_DISPONIBLE);
      return this.describir(tx, practica, estudiante, new Date());
    };
    // Un solo instante: quien acaba de perder al estudiante no recibe un nombre posterior.
    return this.prisma.$transaction(leer, { isolationLevel: 'RepeatableRead' });
  }

  /** Anota que hubo uso. Una práctica que ya terminó no se reabre. */
  async registrarActividad(id: string, tutorId: string): Promise<void> {
    await this.enTransaccion(async (tx) => {
      const practica = await this.bloquearPractica(tx, id, tutorId);
      if (!(await this.estudianteDe(tx, practica))) throw new NotFoundException(NO_DISPONIBLE);
      const ahora = new Date();
      if (finDe(practica, ahora)) {
        throw new ConflictException(
          'Esta práctica ya terminó. Vuelva a la lista de estudiantes y abra una práctica nueva.',
        );
      }
      // La hora nunca retrocede.
      await tx.sesionPractica.updateMany({
        where: { id, ultimaActividadEn: { lt: ahora } },
        data: { ultimaActividadEn: ahora },
      });
    });
  }

  /**
   * Quien la abrió siempre puede cerrarla, aunque ya no tenga al estudiante: cerrar no entrega datos. Repetirlo
   * no cambia nada. Tras una hora sin actividad ya había terminado, y el cierre no la alarga.
   */
  async cerrar(id: string, tutorId: string): Promise<void> {
    await this.enTransaccion(async (tx) => {
      const practica = await this.bloquearPractica(tx, id, tutorId);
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
   * todavía puede seguir en ella, exige confirmarlo. Hoy solo hay sesiones guiadas ordinarias: las de otro
   * tipo o finalidad las puede seguir quien no es su tutor.
   */
  private async cerrarLaAbierta(
    tx: Prisma.TransactionClient,
    estudianteId: string,
    tutorId: string,
    confirmado: boolean | undefined,
    ahora: Date,
  ): Promise<void> {
    const abierta = await tx.sesionPractica.findFirst({ where: { estudianteId, fechaFin: null } });
    if (!abierta) return;
    const { id, abiertaPorId, ultimaActividadEn } = abierta;
    const fin = finDe(abierta, ahora);
    if (
      !confirmado &&
      !fin &&
      abiertaPorId !== tutorId &&
      (await this.grupos.esPropio(tx, estudianteId, abiertaPorId))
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

  /** La práctica que abrió esta persona, con la cuenta del estudiante bloqueada. */
  private async bloquearPractica(
    tx: Prisma.TransactionClient,
    id: string,
    tutorId: string,
  ): Promise<SesionPractica> {
    const suya = await tx.sesionPractica.findFirst({
      where: { id, abiertaPorId: tutorId },
      select: { estudianteId: true },
    });
    if (!suya) throw new NotFoundException(NO_DISPONIBLE);
    await this.identidad.bloquear(tx, [suya.estudianteId]);
    // Otra vez: pudo cambiar mientras se esperaba el bloqueo.
    return tx.sesionPractica.findUniqueOrThrow({ where: { id } });
  }

  /** El estudiante de la práctica, o nada si quien la abrió ya no lo tiene o la cuenta está suprimida (RN-02). */
  private async estudianteDe(
    tx: Prisma.TransactionClient,
    { estudianteId, abiertaPorId }: SesionPractica,
  ): Promise<Estudiante | undefined> {
    if (!(await this.grupos.esPropio(tx, estudianteId, abiertaPorId))) return undefined;
    const [estudiante] = await this.identidad.estudiantes([estudianteId], new Date(), tx);
    return estudiante;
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
    };
  }

  /** Tras esperar un bloqueo, cada consulta ve lo que confirmó la otra transacción. */
  private enTransaccion<T>(trabajo: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(trabajo, { isolationLevel: 'ReadCommitted' });
  }
}

/** Cuándo terminó, o nada si sigue. Sin un cierre, termina en su última actividad al cumplirse una hora. */
function finDe(
  { fechaFin, ultimaActividadEn }: Pick<SesionPractica, 'fechaFin' | 'ultimaActividadEn'>,
  ahora: Date,
): Date | undefined {
  if (fechaFin) return fechaFin;
  return ahora.getTime() - ultimaActividadEn.getTime() >= INACTIVIDAD
    ? ultimaActividadEn
    : undefined;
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
