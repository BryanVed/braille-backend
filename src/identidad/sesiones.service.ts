import { Injectable } from '@nestjs/common';
import type { SesionVigente } from '../comun/acceso.js';
import type { NombreRol } from '../comun/roles.js';
import type { MedioAcceso, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { crearToken, huellaDeToken } from './token.js';

const MINUTO = 60_000;
const INACTIVIDAD = 60 * MINUTO;
const LIMITE_TOTAL = 24 * 60 * MINUTO;

/** Roles que abre cada credencial (RN-03). */
const ROLES_POR_MEDIO: Record<MedioAcceso, NombreRol[]> = {
  CODIGO: ['ESTUDIANTE'],
  CONTRASENA: ['TUTOR', 'ADMINISTRADOR'],
};

const ROLES_DE_LA_CUENTA = {
  roles: { select: { rol: { select: { nombre: true } } } },
} satisfies Prisma.UsuarioSelect;

/** Cuentas activas con algún rol que esa credencial abre (RN-03). */
export const cuentaQueEntraCon = (medio: MedioAcceso) =>
  ({
    estadoCuenta: 'ACTIVA',
    roles: {
      some: { rol: { nombre: { in: ROLES_POR_MEDIO[medio].map((rol) => rol.toLowerCase()) } } },
    },
  }) satisfies Prisma.UsuarioWhereInput;

/**
 * Sesiones de acceso (ADR-0021). La cookie lleva el token y la tabla guarda solo su huella: revocar una
 * sesión es borrar su fila. Es interno de `identidad`.
 */
@Injectable()
export class SesionesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Crea la sesión y devuelve su token, que no se puede volver a consultar. No la crea si la cuenta no
   * está activa o la credencial no le da ningún rol.
   *
   * No comprueba la credencial. Quien la llame debe bloquear antes la cuenta con `FOR SHARE` y revisar
   * otra vez la huella, en la misma transacción (ADR-0021, sección 6).
   */
  async abrir(
    tx: Prisma.TransactionClient,
    { usuarioId, medio }: { usuarioId: string; medio: MedioAcceso },
    ahora = new Date(),
  ): Promise<string | undefined> {
    const cuenta = await tx.usuario.findUnique({
      where: { id: usuarioId, estadoCuenta: 'ACTIVA' },
      select: ROLES_DE_LA_CUENTA,
    });
    if (!cuenta || rolesEfectivos(cuenta.roles, medio).length === 0) return undefined;

    const token = crearToken();
    await tx.sesionAcceso.create({
      data: {
        tokenHash: huellaDeToken(token),
        usuarioId,
        medio,
        creadaEn: ahora,
        ultimaActividadEn: ahora,
        venceEn: sumar(ahora, LIMITE_TOTAL),
      },
    });
    return token;
  }

  /** La sesión, si sigue vigente. Lee la cuenta y sus roles cada vez: un cambio rige de inmediato. */
  async buscar(
    token: string,
    ahora = new Date(),
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<SesionVigente | undefined> {
    const sesion = await db.sesionAcceso.findUnique({
      where: {
        tokenHash: huellaDeToken(token),
        ...vigente(ahora),
        usuario: { estadoCuenta: 'ACTIVA' },
      },
      include: { usuario: { select: { nombreOSeudonimo: true, ...ROLES_DE_LA_CUENTA } } },
    });
    if (!sesion) return undefined;

    const { id, usuarioId, usuario, medio, ultimaActividadEn, venceEn } = sesion;
    const roles = rolesEfectivos(usuario.roles, medio);
    if (roles.length === 0) return undefined;
    return {
      id,
      usuario: { id: usuarioId, nombre: usuario.nombreOSeudonimo },
      roles,
      ultimaActividadEn,
      venceEn,
    };
  }

  /**
   * Anota que la persona hizo algo, como máximo una vez por minuto. Devuelve la última actividad
   * guardada, o nada si la sesión venció o se cerró. Nunca crea la fila ni retrocede la hora.
   */
  async registrarActividad(
    id: string,
    ahora = new Date(),
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<Date | undefined> {
    // Las condiciones van en el UPDATE: tras esperar un bloqueo, PostgreSQL las evalúa otra vez.
    await db.sesionAcceso.updateMany({
      where: { id, AND: [vigente(ahora), { ultimaActividadEn: { lte: sumar(ahora, -MINUTO) } }] },
      data: { ultimaActividadEn: ahora },
    });
    const sesion = await db.sesionAcceso.findUnique({
      where: { id, ...vigente(ahora) },
      select: { ultimaActividadEn: true },
    });
    return sesion?.ultimaActividadEn;
  }

  /** Segundos completos que quedan antes de cada límite. */
  segundosRestantes({ ultimaActividadEn, venceEn }: SesionVigente, ahora = new Date()) {
    const hasta = (limite: Date) =>
      Math.max(0, Math.floor((limite.getTime() - ahora.getTime()) / 1000));
    return {
      segundosParaInactividad: hasta(sumar(ultimaActividadEn, INACTIVIDAD)),
      segundosParaLimite: hasta(venceEn),
    };
  }

  async cerrar(token: string, db: Prisma.TransactionClient = this.prisma): Promise<void> {
    await db.sesionAcceso.deleteMany({ where: { tokenHash: huellaDeToken(token) } });
  }

  /** Las de una cuenta abiertas con una credencial. Se llama en la transacción que la cambia. */
  async cerrarTodas(
    tx: Prisma.TransactionClient,
    cuales: { usuarioId: string; medio: MedioAcceso },
  ): Promise<void> {
    await tx.sesionAcceso.deleteMany({ where: cuales });
  }

  /** Borra las vencidas de todas las cuentas. Omite, sin esperar, las que otra transacción bloquea. */
  async borrarVencidas(
    ahora = new Date(),
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    await db.$executeRaw`
      DELETE FROM "SesionAcceso" WHERE id IN (
        SELECT id FROM "SesionAcceso"
        WHERE vence_en <= ${ahora} OR ultima_actividad_en <= ${sumar(ahora, -INACTIVIDAD)}
        FOR UPDATE SKIP LOCKED
      )`;
  }
}

/** Dentro de los dos límites. Al cumplirse exactamente cualquiera, la sesión ya venció. */
function vigente(ahora: Date) {
  return {
    venceEn: { gt: ahora },
    ultimaActividadEn: { gt: sumar(ahora, -INACTIVIDAD) },
  } satisfies Prisma.SesionAccesoWhereInput;
}

function rolesEfectivos(
  deLaCuenta: { rol: { nombre: string } }[],
  medio: MedioAcceso,
): NombreRol[] {
  const nombres = deLaCuenta.map(({ rol }) => rol.nombre.toUpperCase());
  return ROLES_POR_MEDIO[medio].filter((rol) => nombres.includes(rol));
}

function sumar(fecha: Date, milisegundos: number): Date {
  return new Date(fecha.getTime() + milisegundos);
}
