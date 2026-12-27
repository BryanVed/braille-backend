import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { esDatoRepetido } from '../comun/dato-repetido.js';
import { crearCampoNombre } from '../comun/nombre.js';
import { ContenidosService } from '../contenidos/contenidos.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const NO_ENCONTRADO = 'No encontramos ese grupo. Vuelva a la lista de grupos y elíjalo otra vez.';

export const campoGrupoId = z.uuid({ error: NO_ENCONTRADO });

export const esquemaGrupo = z
  .strictObject({ nombre: crearCampoNombre('Escriba el nombre del grupo.', 'Grupo de la mañana') })
  .meta({ id: 'DatosDeGrupo' });
export type DatosDeGrupo = z.infer<typeof esquemaGrupo>;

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
}

function explicarNombreRepetido(error: unknown): never {
  if (!esDatoRepetido(error, 'uq_grupo_tutor_nombre')) throw error;
  throw new ConflictException('Ya tiene un grupo con ese nombre. Escriba otro.');
}
