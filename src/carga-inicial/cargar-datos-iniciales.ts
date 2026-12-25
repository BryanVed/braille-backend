import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { METODOLOGIA, MODULOS, ROLES } from './catalogo.js';

/**
 * Crea lo que falta y corrige lo que cambió, buscando cada fila por su clave natural. No borra nada
 * ni lee tablas de personas, así que se puede repetir (RN-28).
 */
export async function cargarCatalogo(tx: Prisma.TransactionClient): Promise<void> {
  for (const rol of ROLES) {
    await tx.rol.upsert({ where: { nombre: rol.nombre }, create: rol, update: {} });
  }

  const { id: metodologiaId } = await tx.metodologia.upsert({
    where: { nombre: METODOLOGIA.nombre },
    create: METODOLOGIA,
    update: METODOLOGIA,
  });

  await rechazarSignosAjenos(tx);
  await liberarMascarasYPosiciones(tx);

  for (const { bloques, ...datos } of MODULOS) {
    const modulo = { ...datos, metodologiaId, esPredefinido: true };
    const { id: moduloId } = await tx.modulo.upsert({
      where: { codigo: modulo.codigo },
      create: modulo,
      update: modulo,
    });

    for (const [b, bloque] of bloques.entries()) {
      for (const [i, simbolo] of bloque.entries()) {
        const { id: simboloId } = await tx.simboloBraille.upsert({
          where: { caracter: simbolo.caracter },
          create: simbolo,
          update: simbolo,
        });
        const posicion = { bloque: b + 1, orden: i + 1 };
        await tx.moduloSimbolo.upsert({
          where: { moduloId_simboloId: { moduloId, simboloId } },
          create: { moduloId, simboloId, ...posicion },
          update: posicion,
        });
      }
    }
  }
}

/**
 * Si una letra cambia de módulo en el catálogo, quedaría en los dos. Como la carga no borra nada, se
 * detiene: la relación anterior puede tener progreso y se corrige con una migración.
 */
async function rechazarSignosAjenos(tx: Prisma.TransactionClient): Promise<void> {
  const ajenos = await tx.moduloSimbolo.findMany({
    where: {
      OR: MODULOS.map(({ codigo, bloques }) => ({
        modulo: { codigo },
        simbolo: { caracter: { notIn: bloques.flat().map((s) => s.caracter) } },
      })),
    },
    include: { modulo: true, simbolo: true },
  });
  if (ajenos.length === 0) return;
  const lista = ajenos.map((a) => `${a.modulo.codigo}: ${a.simbolo.caracter}`).join(', ');
  throw new Error(`Hay signos que no corresponden a su módulo según el catálogo (${lista}).`);
}

/**
 * Los índices únicos se comprueban fila por fila: sin este paso, corregir dos signos intercambiados
 * (la e y la i, que son espejo) chocaría a mitad de camino. La máscara solo es única fuera de los
 * puntos y la posición no tiene mínimo; el resto de la carga deja los valores definitivos.
 */
async function liberarMascarasYPosiciones(tx: Prisma.TransactionClient): Promise<void> {
  const caracter = { in: MODULOS.flatMap((m) => m.bloques.flat()).map((s) => s.caracter) };
  await tx.simboloBraille.updateMany({ where: { caracter }, data: { tipo: 'PUNTO' } });
  await tx.moduloSimbolo.updateMany({
    where: { modulo: { codigo: { in: MODULOS.map((m) => m.codigo) } } },
    data: { orden: { multiply: -1 } },
  });
}

/** Todo o nada: si algo falla, la base queda como estaba. */
export async function cargarDatosIniciales(db: PrismaClient): Promise<void> {
  await db.$transaction(cargarCatalogo, { timeout: 60_000 });
}
