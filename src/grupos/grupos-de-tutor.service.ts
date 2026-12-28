import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import type { SesionVigente } from '../comun/acceso.js';
import { esDatoRepetido } from '../comun/dato-repetido.js';
import { crearCampoNombre } from '../comun/nombre.js';
import { ContenidosService } from '../contenidos/contenidos.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { IdentidadService, type Estudiante } from '../identidad/identidad.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  campoEstudianteId,
  esAdministrador,
  ESTUDIANTE_NO_ENCONTRADO,
  GruposService,
} from './grupos.service.js';

const NO_ENCONTRADO = 'No encontramos ese grupo. Vuelva a la lista de grupos y elíjalo otra vez.';

export const campoGrupoId = z.uuid({ error: NO_ENCONTRADO });

export const esquemaGrupo = z
  .strictObject({ nombre: crearCampoNombre('Escriba el nombre del grupo.', 'Grupo de la mañana') })
  .meta({ id: 'DatosDeGrupo' });
export type DatosDeGrupo = z.infer<typeof esquemaGrupo>;

export const esquemaEstudiantePorAgregar = z
  .strictObject({ estudianteId: campoEstudianteId })
  .meta({ id: 'EstudiantePorAgregar' });
export type EstudiantePorAgregar = z.infer<typeof esquemaEstudiantePorAgregar>;

export interface GrupoVisible {
  id: string;
  nombre: string;
}

/**
 * Los grupos de un tutor (RF-31). Solo los usa su dueño, que nunca cambia. Si dos nombres son iguales lo
 * decide `uq_grupo_tutor_nombre`, también entre dos peticiones simultáneas.
 */
@Injectable()
export class GruposDeTutorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly contenidos: ContenidosService,
    private readonly identidad: IdentidadService,
    private readonly estudiantes: GruposService,
  ) {}

  async crear(datos: DatosDeGrupo, tutorId: string): Promise<GrupoVisible> {
    const nombre = datos.nombre.trim();
    const metodologiaId = await this.contenidos.metodologiaPredeterminada();
    const { id } = await this.prisma.grupo
      .create({
        data: { nombre, tutorId, metodologiaId, fechaCreacion: new Date() },
        select: { id: true },
      })
      .catch(explicarNombreRepetido);
    return { id, nombre };
  }

  /** Por nombre. */
  async lista(tutorId: string): Promise<GrupoVisible[]> {
    return this.prisma.grupo.findMany({
      where: { tutorId },
      select: { id: true, nombre: true },
      orderBy: [{ nombre: 'asc' }, { id: 'asc' }],
    });
  }

  /** El `404` es el mismo si no existe y si es de otro tutor. Va antes que el `409`: así no lo revela. */
  async renombrar(id: string, datos: DatosDeGrupo, tutorId: string): Promise<void> {
    const { count } = await this.prisma.grupo
      .updateMany({ where: { id, tutorId }, data: { nombre: datos.nombre.trim() } })
      .catch(explicarNombreRepetido);
    if (!count) throw new NotFoundException(NO_ENCONTRADO);
  }

  /** El grupo con los estudiantes que siguen en él, por nombre. De cada uno, solo cómo se llama (RNF-05). */
  async ver(id: string, tutorId: string): Promise<GrupoVisible & { estudiantes: GrupoVisible[] }> {
    const leer = async (tx: Prisma.TransactionClient) => {
      const grupo = await tx.grupo.findFirst({
        where: { id, tutorId },
        select: {
          id: true,
          nombre: true,
          miembros: { where: { activo: true }, select: { usuarioId: true } },
        },
      });
      if (!grupo) throw new NotFoundException(NO_ENCONTRADO);
      const ids = grupo.miembros.map(({ usuarioId }) => usuarioId);
      const estudiantes = await this.identidad.estudiantes(ids, new Date(), tx);
      return {
        id: grupo.id,
        nombre: grupo.nombre,
        estudiantes: estudiantes.map((estudiante) => ({
          id: estudiante.id,
          nombre: estudiante.nombre,
        })),
      };
    };
    // Un solo instante, por lo mismo que la lista de estudiantes.
    return this.prisma.$transaction(leer, { isolationLevel: 'RepeatableRead' });
  }

  /** Agrega a un estudiante propio o reactiva su fila (RN-21). Si ya está, no cambia nada. */
  async agregar(grupoId: string, estudianteId: string, sesion: SesionVigente): Promise<void> {
    await this.enTransaccion(async (tx) => {
      await this.exigirGrupoPropio(tx, grupoId, sesion.usuario.id);
      await this.identidad.bloquear(tx, [estudianteId]);
      const [estudiante] = await this.identidad.estudiantes([estudianteId], new Date(), tx);
      if (!estudiante) throw new NotFoundException(ESTUDIANTE_NO_ENCONTRADO);
      if (!(await this.estudiantes.esPropio(tx, estudianteId, sesion.usuario.id))) {
        throw rechazoDeAjeno(estudiante, sesion);
      }
      if (estudiante.estado === 'REGISTRO_PREVIO') {
        throw new ConflictException(
          'El estudiante todavía no tiene la cuenta activa. Actívela primero y después agréguelo al grupo.',
        );
      }

      const where = { grupoId_usuarioId: { grupoId, usuarioId: estudianteId } };
      const miembro = await tx.miembroGrupo.findUnique({ where });
      if (miembro?.activo) return;
      const fechaIngreso = new Date();
      await tx.miembroGrupo.upsert({
        where,
        create: { grupoId, usuarioId: estudianteId, fechaIngreso },
        update: { activo: true, fechaIngreso },
      });
    });
  }

  /**
   * Lo quita solo de este grupo (RN-21). No exige que siga siendo un estudiante propio ni que la cuenta exista
   * todavía: quitarlo otra vez no cambia nada, y un `404` revelaría que la suprimieron.
   */
  async quitar(grupoId: string, estudianteId: string, tutorId: string): Promise<void> {
    await this.enTransaccion(async (tx) => {
      await this.exigirGrupoPropio(tx, grupoId, tutorId);
      await this.identidad.bloquear(tx, [estudianteId]);
      const where = { grupoId, usuarioId: estudianteId };
      if (!(await tx.miembroGrupo.count({ where }))) {
        throw new NotFoundException(ESTUDIANTE_NO_ENCONTRADO);
      }
      await this.estudiantes.sacarDeGrupos(tx, estudianteId, [grupoId]);
    });
  }

  /** Tras esperar un bloqueo, cada consulta ve lo que confirmó la otra transacción. */
  private enTransaccion(trabajo: (tx: Prisma.TransactionClient) => Promise<void>): Promise<void> {
    return this.prisma.$transaction(trabajo, { isolationLevel: 'ReadCommitted' });
  }

  /**
   * Va antes que cualquier dato del estudiante, y sin bloquear nada: el dueño nunca cambia. Si algún día un
   * grupo se puede cerrar, agregar debe bloquear su fila después de la cuenta.
   */
  private async exigirGrupoPropio(
    tx: Prisma.TransactionClient,
    id: string,
    tutorId: string,
  ): Promise<void> {
    if (!(await tx.grupo.count({ where: { id, tutorId } }))) {
      throw new NotFoundException(NO_ENCONTRADO);
    }
  }
}

/** Un administrador ve a todos los estudiantes en su lista: a él se le dice el motivo. */
function rechazoDeAjeno({ id, esCuentaDePrueba }: Estudiante, { usuario, roles }: SesionVigente) {
  if (!esAdministrador(roles)) return new NotFoundException(ESTUDIANTE_NO_ENCONTRADO);
  if (esCuentaDePrueba) {
    return new ConflictException('Es una cuenta de prueba: no se agrega a grupos.');
  }
  if (id === usuario.id) return new ConflictException('No puede agregarse a su propio grupo.');
  return new ConflictException(
    'Ese estudiante no está a su cargo. Asígnese primero como su tutor y después agréguelo al grupo.',
  );
}

function explicarNombreRepetido(error: unknown): never {
  if (!esDatoRepetido(error, 'uq_grupo_tutor_nombre')) throw error;
  throw new ConflictException('Ya tiene un grupo con ese nombre. Escriba otro.');
}
