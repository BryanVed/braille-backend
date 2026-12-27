import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

/** Lo que `contenidos` ofrece a los demás módulos (ADR-0022). */
@Injectable()
export class ContenidosService {
  constructor(private readonly prisma: PrismaService) {}

  /** El identificador de la metodología de un grupo nuevo (RN-22). Falla si falta la carga inicial. */
  async metodologiaPredeterminada(): Promise<string> {
    const { id } = await this.prisma.metodologia.findFirstOrThrow({
      where: { esPredeterminada: true },
      select: { id: true },
    });
    return id;
  }
}
