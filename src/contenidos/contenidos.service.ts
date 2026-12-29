import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Un signo del catálogo. Los de tipo punto enseñan la celda y no son letras. */
export interface Signo {
  id: string;
  esPunto: boolean;
  mascara: number;
}

/** Un módulo con sus signos en el orden en que se enseñan: por bloque y, en cada uno, por orden (RN-36). */
export interface ModuloConSignos {
  id: string;
  /** El módulo 0, «Conocer el cajetín» (RF-44). */
  esCajetin: boolean;
  signos: { id: string; caracter: string }[];
}

const CON_SIGNOS = {
  simbolos: {
    orderBy: [{ bloque: 'asc' }, { orden: 'asc' }],
    select: { simbolo: { select: { id: true, caracter: true } } },
  },
} satisfies Prisma.ModuloInclude;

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

  async signo(tx: Prisma.TransactionClient, caracter: string): Promise<Signo | undefined> {
    const signo = await tx.simboloBraille.findUnique({
      where: { caracter },
      select: { id: true, tipo: true, mascara: true },
    });
    if (!signo) return undefined;
    return { id: signo.id, esPunto: signo.tipo === 'PUNTO', mascara: signo.mascara };
  }

  async modulo(tx: Prisma.TransactionClient, id: string): Promise<ModuloConSignos | undefined> {
    const modulo = await tx.modulo.findUnique({ where: { id }, include: CON_SIGNOS });
    return modulo ? conSignos(modulo) : undefined;
  }

  /** Los módulos de una metodología, en orden. Todos son predefinidos, así que tienen código. */
  async modulosDe(
    tx: Prisma.TransactionClient,
    metodologiaId: string,
  ): Promise<(ModuloConSignos & { codigo: string; nombre: string })[]> {
    const modulos = await tx.modulo.findMany({
      where: { metodologiaId },
      orderBy: { orden: 'asc' },
      include: CON_SIGNOS,
    });
    return modulos.map((modulo) => ({
      ...conSignos(modulo),
      codigo: modulo.codigo!,
      nombre: modulo.nombre,
    }));
  }

  /** De estos signos, los que no son puntos sueltos. */
  async soloLetras(tx: Prisma.TransactionClient, ids: string[]): Promise<string[]> {
    const letras = await tx.simboloBraille.findMany({
      where: { id: { in: ids }, tipo: { not: 'PUNTO' } },
      select: { id: true },
    });
    return letras.map(({ id }) => id);
  }
}

function conSignos({
  id,
  tipoModulo,
  simbolos,
}: Prisma.ModuloGetPayload<{ include: typeof CON_SIGNOS }>): ModuloConSignos {
  return {
    id,
    esCajetin: tipoModulo === 'CAJETIN',
    signos: simbolos.map(({ simbolo }) => simbolo),
  };
}
