import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { hoyEnBogota, inicioDelDiaEnBogota } from '../comun/fecha.js';
import { crearCampoNombre } from '../comun/nombre.js';
import { CONFIGURACION, type Configuracion } from '../config/configuracion.js';
import type { PreferenciaEstudiante, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  exigirTextoDefinitivo,
  exigirTextoDelAcudiente,
  VERSION_FICTICIA,
} from './autorizacion-datos.js';
import { campoAutorizacion, camposDeAutorizacionDelAcudiente } from './campos-de-cuenta.js';
import { CodigosService, CodigoSinCambio, type CodigoNuevo } from './codigos.service.js';
import { guardarCuenta } from './guardar-cuenta.js';
import { BLOQUEO_DE_SEUDONIMOS, generarSeudonimo } from './seudonimo.js';
import { SesionesService } from './sesiones.service.js';

const MAYORIA_DE_EDAD = 18;
const EDAD_MAXIMA = 120;
const EDAD_INVALIDA = `Escriba la edad en años, con números. Debe ser de ${MAYORIA_DE_EDAD} a ${EDAD_MAXIMA}.`;

const EDAD_DE_MENOR_INVALIDA = `Escriba la edad en años, con números. Debe ser de 1 a ${MAYORIA_DE_EDAD - 1}.`;
const INTENTOS_DE_SEUDONIMO = 5;

const campoNombreDeEstudiante = crearCampoNombre(
  'Escriba el nombre o el seudónimo del estudiante.',
);

/** Datos de un estudiante adulto (RF-27). */
const camposDeEstudiante = {
  nombre: campoNombreDeEstudiante,
  edad: z
    .number({ error: EDAD_INVALIDA })
    .superRefine((edad, contexto) => {
      if (!Number.isInteger(edad) || edad < 0 || edad > EDAD_MAXIMA) {
        contexto.addIssue(EDAD_INVALIDA);
      } else if (edad < MAYORIA_DE_EDAD) {
        contexto.addIssue(
          'Para menores de 18 años, haga primero el registro previo. No se guardó ningún dato.',
        );
      }
    })
    .meta({ type: 'integer', minimum: MAYORIA_DE_EDAD, maximum: EDAD_MAXIMA }),
  autorizacion: campoAutorizacion,
};
export type DatosDeEstudiante = z.infer<z.ZodObject<typeof camposDeEstudiante>>;

/** Datos de un menor, que solo se reciben al activar su cuenta (RN-05). */
const camposDeActivacion = {
  nombre: campoNombreDeEstudiante,
  edad: z
    .number({ error: EDAD_DE_MENOR_INVALIDA })
    .superRefine((edad, contexto) => {
      if (!Number.isInteger(edad) || edad < 1 || edad > EDAD_MAXIMA) {
        contexto.addIssue(EDAD_DE_MENOR_INVALIDA);
      } else if (edad >= MAYORIA_DE_EDAD) {
        contexto.addIssue(
          'Si la persona ya tiene 18 años, cree una cuenta de adulto con su propia autorización.',
        );
      }
    })
    .meta({ type: 'integer', minimum: 1, maximum: MAYORIA_DE_EDAD - 1 }),
};
export type DatosDeActivacion = z.infer<z.ZodObject<typeof camposDeActivacion>>;
export type AutorizacionDelAcudiente = z.infer<
  z.ZodObject<typeof camposDeAutorizacionDelAcudiente>
>;

/** Datos de una cuenta de prueba (RN-44). No es de nadie: sin edad ni autorización. */
const camposDeCuentaDePrueba = {
  nombre: crearCampoNombre('Escriba un nombre ficticio para la cuenta de prueba.'),
};
export type DatosDeCuentaDePrueba = z.infer<z.ZodObject<typeof camposDeCuentaDePrueba>>;

const TUTOR_ACTIVO = {
  estadoCuenta: 'ACTIVA',
  roles: { some: { rol: { nombre: 'tutor' } } },
} satisfies Prisma.UsuarioWhereInput;

const ADMINISTRADOR_ACTIVO = {
  estadoCuenta: 'ACTIVA',
  roles: { some: { rol: { nombre: 'administrador' } } },
} satisfies Prisma.UsuarioWhereInput;

export interface Estudiante {
  id: string;
  nombre: string;
  estado: 'ACTIVA' | 'REGISTRO_PREVIO';
  esMenorDeEdad: boolean;
  /** Solo en un registro previo: si ya tiene la autorización vigente del acudiente. */
  tieneAutorizacion?: boolean;
  esCuentaDePrueba: boolean;
}

/** Las que se aplican a una práctica (RN-49). Sin los ajustes de baja visión, que son datos sensibles. */
export type PreferenciasDePractica = Pick<
  PreferenciaEstudiante,
  'modoNarracion' | 'modoEscritura' | 'orientacionBotones' | 'tiempoCierreS' | 'anunciarPunto'
>;

/**
 * Lo que `identidad` ofrece a los demás módulos (ADR-0022). No comprueba si el estudiante es propio: eso
 * lo sabe `grupos`.
 */
@Injectable()
export class IdentidadService {
  /** Reglas de los datos que recibe `crearEstudiante`. Con ellas arma `grupos` el cuerpo de su operación. */
  static readonly camposDeEstudiante = camposDeEstudiante;
  static readonly camposDeCuentaDePrueba = camposDeCuentaDePrueba;
  static readonly camposDeAutorizacionDelAcudiente = camposDeAutorizacionDelAcudiente;
  static readonly camposDeActivacion = camposDeActivacion;

  constructor(
    private readonly prisma: PrismaService,
    private readonly codigos: CodigosService,
    private readonly sesiones: SesionesService,
    @Inject(CONFIGURACION) private readonly configuracion: Configuracion,
  ) {}

  /** Responde `503` en producción mientras el texto de la autorización sea el ficticio. */
  comprobarQueSePuedenCrear(): void {
    exigirTextoDefinitivo(this.configuracion);
  }

  /** Responde `503` en producción mientras el texto del acudiente sea el ficticio. */
  comprobarQueSePuedeAutorizar(): void {
    exigirTextoDelAcudiente(this.configuracion);
  }

  /** Ver `CodigosService.conCodigoNuevo`: el trabajo abre su propia transacción. */
  conCodigoNuevo<T>(trabajo: (codigo: CodigoNuevo) => Promise<T>): Promise<T> {
    return this.codigos.conCodigoNuevo(trabajo);
  }

  /** Guarda la cuenta activa, con el rol, la autorización, las preferencias y el código (RN-04). */
  async crearEstudiante(
    tx: Prisma.TransactionClient,
    { nombre, edad, autorizacion }: DatosDeEstudiante,
    { codigo, creadorId }: { codigo: CodigoNuevo; creadorId: string },
    ahora: Date,
  ): Promise<string> {
    const { id: rolId } = await tx.rol.findUniqueOrThrow({
      where: { nombre: 'estudiante' },
      select: { id: true },
    });
    const cuenta = { nombre, rolId, versionAutorizacion: autorizacion.version, creadorId };
    return guardarCuenta(tx, { ...cuenta, estudiante: { edad, codigoHash: codigo.huella } }, ahora);
  }

  /**
   * Guarda una cuenta ficticia, activa y con las preferencias iniciales (RN-44). No lleva autorización,
   * porque no hay una persona que la dé, y por eso se puede crear en producción sin el texto definitivo.
   */
  async crearCuentaDePrueba(nombre: string, creadorId: string): Promise<string> {
    const ahora = new Date();
    const { id } = await this.prisma.usuario.create({
      data: {
        nombreOSeudonimo: nombre,
        esMenorEdad: false,
        estadoCuenta: 'ACTIVA',
        esCuentaPrueba: true,
        creadoPor: { connect: { id: creadorId } },
        fechaRegistro: ahora,
        roles: {
          create: {
            rol: { connect: { nombre: 'estudiante' } },
            fechaAsignacion: ahora,
            asignadoPor: { connect: { id: creadorId } },
          },
        },
        preferencia: { create: { actualizadoEn: ahora } },
      },
      select: { id: true },
    });
    return id;
  }

  /**
   * Guarda el registro previo de un menor: un seudónimo generado, la marca de menor y el rol (RN-05). Nada
   * más, porque todavía no hay autorización. Las cuentas que use la transacción ya deben estar bloqueadas.
   */
  async registrarMenor(
    tx: Prisma.TransactionClient,
    creadorId: string,
    ahora: Date,
  ): Promise<{ id: string; seudonimo: string }> {
    const seudonimo = await this.seudonimoLibre(tx);
    const { id } = await tx.usuario.create({
      data: {
        nombreOSeudonimo: seudonimo,
        esMenorEdad: true,
        estadoCuenta: 'PREREGISTRO_MENOR',
        creadoPor: { connect: { id: creadorId } },
        fechaRegistro: ahora,
        roles: {
          create: {
            rol: { connect: { nombre: 'estudiante' } },
            fechaAsignacion: ahora,
            asignadoPor: { connect: { id: creadorId } },
          },
        },
      },
      select: { id: true },
    });
    return { id, seudonimo };
  }

  /** Nadie más guarda un registro previo hasta que termine la transacción: así no se repite. */
  private async seudonimoLibre(tx: Prisma.TransactionClient): Promise<string> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BLOQUEO_DE_SEUDONIMOS}::bigint)`;
    for (let intento = 1; intento <= INTENTOS_DE_SEUDONIMO; intento++) {
      const seudonimo = generarSeudonimo();
      const ocupado = await tx.usuario.count({ where: { nombreOSeudonimo: seudonimo } });
      if (!ocupado) return seudonimo;
    }
    throw new Error('No se encontró un seudónimo libre');
  }

  /**
   * Registra la autorización que firmó el acudiente (RN-14). No guarda ningún dato suyo. Solo hay una sin
   * retirar: la segunda recibe `409`. La cuenta ya debe estar bloqueada.
   */
  async registrarAutorizacionDelAcudiente(
    tx: Prisma.TransactionClient,
    usuarioId: string,
    { version, fechaFirma }: AutorizacionDelAcudiente,
    registradoPorId: string,
  ): Promise<void> {
    const tipo = 'TRATAMIENTO_DATOS';
    if (await tx.registroAutorizacion.count({ where: { usuarioId, tipo, fechaRetiro: null } })) {
      throw new ConflictException('La autorización del acudiente ya está registrada.');
    }
    await tx.registroAutorizacion.create({
      data: {
        usuarioId,
        tipo,
        otorgadoPor: 'ACUDIENTE',
        versionFormato: version,
        fechaOtorgamiento: inicioDelDiaEnBogota(fechaFirma),
        registradoPorId,
      },
    });
  }

  /**
   * Convierte un registro previo en una cuenta activa, con las preferencias iniciales y el código (RN-05). El
   * nombre reemplaza al seudónimo. No comprueba el estado ni la autorización. Va dentro de `conCodigoNuevo`.
   */
  async activarMenor(
    tx: Prisma.TransactionClient,
    id: string,
    { nombre, edad }: DatosDeActivacion,
    { huella }: CodigoNuevo,
  ): Promise<void> {
    await tx.usuario.update({
      where: { id },
      data: {
        nombreOSeudonimo: nombre,
        edadDeclarada: edad,
        estadoCuenta: 'ACTIVA',
        codigoAccesoHash: huella,
        preferencia: { create: { actualizadoEn: new Date() } },
      },
    });
  }

  /**
   * Bloquea las cuentas hasta el final de la transacción, siempre en el mismo orden (ADR-0022, sección 4).
   * Va antes que cualquier otro bloqueo. Omite las que no existen.
   */
  async bloquear(tx: Prisma.TransactionClient, ids: string[]): Promise<void> {
    await tx.$queryRaw`
      SELECT id FROM "Usuario" WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
  }

  /**
   * Cambia el código y cierra las sesiones abiertas con el anterior (RN-06; ADR-0021, sección 7). La cuenta
   * ya debe estar bloqueada: así, una entrada simultánea queda antes, y su sesión se borra, o después, y
   * falla. Va dentro de `conCodigoNuevo`.
   */
  async cambiarCodigo(
    tx: Prisma.TransactionClient,
    usuarioId: string,
    { huella }: CodigoNuevo,
  ): Promise<void> {
    const { codigoAccesoHash } = await tx.usuario.findUniqueOrThrow({
      where: { id: usuarioId },
      select: { codigoAccesoHash: true },
    });
    if (codigoAccesoHash === huella) throw new CodigoSinCambio();
    await tx.usuario.update({ where: { id: usuarioId }, data: { codigoAccesoHash: huella } });
    await this.sesiones.cerrarTodas(tx, { usuarioId, medio: 'CODIGO' });
  }

  /**
   * Si el grupo principal del estudiante es uno de estos, queda sin ninguno (RN-21). La cuenta ya debe estar
   * bloqueada.
   */
  async quitarGrupoPrincipal(
    tx: Prisma.TransactionClient,
    usuarioId: string,
    grupoIds: string[],
  ): Promise<void> {
    await tx.preferenciaEstudiante.updateMany({
      where: { usuarioId, grupoPrincipalId: { in: grupoIds } },
      data: { grupoPrincipalId: null, actualizadoEn: new Date() },
    });
  }

  async preferenciasDePractica(
    tx: Prisma.TransactionClient,
    usuarioId: string,
  ): Promise<PreferenciasDePractica> {
    return tx.preferenciaEstudiante.findUniqueOrThrow({
      where: { usuarioId },
      select: {
        modoNarracion: true,
        modoEscritura: true,
        orientacionBotones: true,
        tiempoCierreS: true,
        anunciarPunto: true,
      },
    });
  }

  /** El tiempo de cierre automático del perfil (RF-11, RN-49). La cuenta ya debe estar bloqueada. */
  async cambiarTiempoDeCierre(
    tx: Prisma.TransactionClient,
    usuarioId: string,
    tiempoCierreS: number,
  ): Promise<void> {
    await tx.preferenciaEstudiante.update({
      where: { usuarioId },
      data: { tiempoCierreS, actualizadoEn: new Date() },
    });
  }

  /** Los tutores con cuenta activa, por nombre. */
  async tutores(): Promise<{ id: string; nombre: string; correo: string | null }[]> {
    const cuentas = await this.prisma.usuario.findMany({
      where: TUTOR_ACTIVO,
      select: { id: true, nombreOSeudonimo: true, correo: true },
      orderBy: [{ nombreOSeudonimo: 'asc' }, { id: 'asc' }],
    });
    return cuentas.map(({ id, nombreOSeudonimo, correo }) => ({
      id,
      nombre: nombreOSeudonimo,
      correo,
    }));
  }

  /** Para confiar en la respuesta, la cuenta debe estar bloqueada. */
  async esTutorActivo(tx: Prisma.TransactionClient, id: string): Promise<boolean> {
    return (await tx.usuario.count({ where: { id, ...TUTOR_ACTIVO } })) > 0;
  }

  /** Para confiar en la respuesta, la cuenta debe estar bloqueada. */
  async esAdministradorActivo(tx: Prisma.TransactionClient, id: string): Promise<boolean> {
    return (await tx.usuario.count({ where: { id, ...ADMINISTRADOR_ACTIVO } })) > 0;
  }

  /** Los estudiantes con cuenta activa o en registro previo, por nombre. Sin `ids`, todos. */
  async estudiantes(
    ids?: string[],
    ahora = new Date(),
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<Estudiante[]> {
    const cuentas = await db.usuario.findMany({
      where: {
        id: { in: ids },
        estadoCuenta: { in: ['ACTIVA', 'PREREGISTRO_MENOR'] },
        roles: { some: { rol: { nombre: 'estudiante' } } },
      },
      select: {
        id: true,
        nombreOSeudonimo: true,
        estadoCuenta: true,
        esMenorEdad: true,
        esCuentaPrueba: true,
        autorizaciones: {
          where: {
            tipo: 'TRATAMIENTO_DATOS',
            otorgadoPor: 'ACUDIENTE',
            fechaRetiro: null,
            // La base pudo usarse antes en desarrollo.
            versionFormato:
              this.configuracion.entorno === 'production'
                ? { not: { startsWith: VERSION_FICTICIA } }
                : undefined,
            OR: [{ vigenteHasta: null }, { vigenteHasta: { gte: hoyEnBogota(ahora) } }],
          },
          select: { id: true },
        },
      },
      orderBy: [{ nombreOSeudonimo: 'asc' }, { id: 'asc' }],
    });
    return cuentas.map((cuenta) => {
      const enRegistroPrevio = cuenta.estadoCuenta === 'PREREGISTRO_MENOR';
      return {
        id: cuenta.id,
        nombre: cuenta.nombreOSeudonimo,
        estado: enRegistroPrevio ? 'REGISTRO_PREVIO' : 'ACTIVA',
        esMenorDeEdad: cuenta.esMenorEdad,
        ...(enRegistroPrevio && { tieneAutorizacion: cuenta.autorizaciones.length > 0 }),
        esCuentaDePrueba: cuenta.esCuentaPrueba,
      };
    });
  }

  /** El nombre de cada cuenta, por su identificador. Omite las suprimidas (RN-19). */
  async nombresDe(
    ids: string[],
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<Map<string, string>> {
    const cuentas = await db.usuario.findMany({
      where: { id: { in: ids }, estadoCuenta: { not: 'ELIMINADA_O_ANONIMIZADA' } },
      select: { id: true, nombreOSeudonimo: true },
    });
    return new Map(cuentas.map(({ id, nombreOSeudonimo }) => [id, nombreOSeudonimo]));
  }
}
