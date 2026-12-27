import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { SesionVigente } from '../comun/acceso.js';
import {
  IdentidadService,
  type DatosDeEstudiante,
  type Estudiante,
} from '../identidad/identidad.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const esquemaEstudiante = z
  .strictObject(IdentidadService.camposDeEstudiante)
  .meta({ id: 'DatosDeEstudiante' });

interface TutorVisible {
  id: string;
  nombre: string;
}

/** Lo que ve un tutor de sus estudiantes. El administrador ve además las cuentas de prueba y los tutores. */
export interface EstudianteVisible extends Omit<Estudiante, 'esCuentaDePrueba'> {
  esCuentaDePrueba?: boolean;
  tutores?: TutorVisible[];
}

/** Estudiantes y sus tutores (RF-27, RN-02). La cuenta la escribe `identidad` (ADR-0022). */
@Injectable()
export class GruposService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identidad: IdentidadService,
  ) {}

  /**
   * Crea la cuenta activa de un estudiante adulto. Si la crea un tutor, queda vinculada con él en la misma
   * transacción (RN-04). El código no se puede volver a consultar.
   */
  async crearEstudiante(datos: DatosDeEstudiante, { usuario, roles }: SesionVigente) {
    this.identidad.comprobarQueSePuedenCrear();
    const nombre = datos.nombre.trim();

    // Cada intento abre otra transacción: un código repetido deja la anterior sin efecto.
    return this.identidad.conCodigoNuevo((codigo) =>
      this.prisma.$transaction(
        async (tx) => {
          const ahora = new Date();
          const autoria = { codigo, creadorId: usuario.id };
          const id = await this.identidad.crearEstudiante(tx, { ...datos, nombre }, autoria, ahora);
          if (!esAdministrador(roles)) {
            await tx.vinculoTutorEstudiante.create({
              data: { tutorId: usuario.id, estudianteId: id, fechaAsignacion: ahora },
            });
          }
          return { id, nombre, codigo: codigo.texto };
        },
        { isolationLevel: 'ReadCommitted' },
      ),
    );
  }

  /** Todos para un administrador. Para un tutor, solo los que tienen un vínculo activo con él. */
  async estudiantes({ usuario, roles }: SesionVigente): Promise<EstudianteVisible[]> {
    return esAdministrador(roles) ? this.todos() : this.propios(usuario.id);
  }

  private async propios(tutorId: string): Promise<EstudianteVisible[]> {
    const vinculos = await this.prisma.vinculoTutorEstudiante.findMany({
      where: { tutorId, activo: true },
      select: { estudianteId: true },
    });
    const estudiantes = await this.identidad.estudiantes(
      vinculos.map(({ estudianteId }) => estudianteId),
    );
    return estudiantes.map(({ id, nombre, estado, esMenorDeEdad, tieneAutorizacion }) => ({
      id,
      nombre,
      estado,
      esMenorDeEdad,
      tieneAutorizacion,
    }));
  }

  private async todos(): Promise<EstudianteVisible[]> {
    const estudiantes = await this.identidad.estudiantes();
    const vinculos = await this.prisma.vinculoTutorEstudiante.findMany({
      where: { activo: true },
      select: { tutorId: true, estudianteId: true },
      orderBy: [{ fechaAsignacion: 'asc' }, { tutorId: 'asc' }],
    });
    const nombres = await this.identidad.nombresDe([...new Set(vinculos.map((v) => v.tutorId))]);
    const tutoresDe = new Map(estudiantes.map(({ id }): [string, TutorVisible[]] => [id, []]));
    for (const { tutorId, estudianteId } of vinculos) {
      const nombre = nombres.get(tutorId);
      if (nombre !== undefined) tutoresDe.get(estudianteId)?.push({ id: tutorId, nombre });
    }
    return estudiantes.map((e) => ({ ...e, tutores: tutoresDe.get(e.id) }));
  }
}

/** Quien tiene los dos roles actúa como administrador. */
const esAdministrador = (roles: SesionVigente['roles']): boolean => roles.includes('ADMINISTRADOR');
