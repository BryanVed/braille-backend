import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Lo que `contenidos` ofrece a los demás módulos (ADR-0022). */
@Injectable()
export class ContenidosService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * El identificador de la metodología de un grupo nuevo (RN-22) y de una práctica sin grupo (RN-23). Falla si
   * falta la carga inicial.
   */
  async metodologiaPredeterminada(db: Prisma.TransactionClient = this.prisma): Promise<string> {
    const { id } = await db.metodologia.findFirstOrThrow({
      where: { esPredeterminada: true },
      select: { id: true },
    });
    return id;
  }

  async nombreDeMetodologia(tx: Prisma.TransactionClient, id: string): Promise<string> {
    const { nombre } = await tx.metodologia.findUniqueOrThrow({
      where: { id },
      select: { nombre: true },
    });
    return nombre;
  }
}
