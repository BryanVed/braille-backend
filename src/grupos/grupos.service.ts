import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import type { SesionVigente } from '../comun/acceso.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  IdentidadService,
  type AutorizacionDelAcudiente,
  type DatosDeActivacion,
  type DatosDeCuentaDePrueba,
  type Estudiante,
} from '../identidad/identidad.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const NO_ENCONTRADO = 'No encontramos a ese estudiante. Vuelva a la lista y elíjalo otra vez.';
const NO_PUEDE_SER_TUTOR =
  'Esa persona no puede ser tutora de este estudiante. Elija a otra de la lista.';

/** En minúsculas, como lo devuelve la base: así se puede comparar. */
export const campoId = z.uuid().toLowerCase();
export const campoEstudianteId = z.uuid({ error: NO_ENCONTRADO }).toLowerCase();
const campoTutorElegido = z.uuid({ error: NO_PUEDE_SER_TUTOR }).toLowerCase();

const campoTutorInicial = campoTutorElegido
  .optional()
  .meta({ description: 'Solo lo envía un administrador. Sin él, la cuenta queda sin tutor.' });

export const esquemaEstudiante = z
  .strictObject({ ...IdentidadService.camposDeEstudiante, tutorId: campoTutorInicial })
  .meta({ id: 'DatosDeEstudiante' });
export type EstudiantePorCrear = z.infer<typeof esquemaEstudiante>;

/** Sin datos del menor. Un tutor no tiene nada que enviar, así que el cuerpo puede faltar. */
export const esquemaRegistroPrevio = z
  .strictObject({ tutorId: campoTutorInicial })
  .prefault({})
  .meta({ id: 'DatosDeRegistroPrevio' });
export type RegistroPrevio = z.infer<typeof esquemaRegistroPrevio>;

export const esquemaAutorizacionDelAcudiente = z
  .strictObject(IdentidadService.camposDeAutorizacionDelAcudiente)
  .meta({ id: 'AutorizacionDelAcudiente' });

export const esquemaActivacion = z
  .strictObject(IdentidadService.camposDeActivacion)
  .meta({ id: 'DatosDeActivacion' });

export const esquemaTutorPorAsignar = z
  .strictObject({ tutorId: campoTutorElegido })
  .meta({ id: 'TutorPorAsignar' });
export type TutorPorAsignar = z.infer<typeof esquemaTutorPorAsignar>;

export const esquemaCuentaDePrueba = z
  .strictObject(IdentidadService.camposDeCuentaDePrueba)
  .meta({ id: 'DatosDeCuentaDePrueba' });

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
   * Crea la cuenta activa de un estudiante adulto. En la misma transacción queda vinculada con el tutor que
   * la crea, o con el que elija el administrador (RN-04). El código no se puede volver a consultar.
   */
  async crearEstudiante({ tutorId: elegido, ...datos }: EstudiantePorCrear, sesion: SesionVigente) {
    exigirQuePuedaElegir(elegido, sesion);
    this.identidad.comprobarQueSePuedenCrear();
    const nombre = datos.nombre.trim();

    // Cada intento abre otra transacción: un código repetido deja la anterior sin efecto.
    return this.identidad.conCodigoNuevo((codigo) =>
      this.crearConTutor(elegido, sesion, async (tx, ahora) => {
        const autoria = { codigo, creadorId: sesion.usuario.id };
        const id = await this.identidad.crearEstudiante(tx, { ...datos, nombre }, autoria, ahora);
        return { id, nombre, codigo: codigo.texto };
      }),
    );
  }

  /**
   * Hace el registro previo de un menor (RN-05): un seudónimo generado y el vínculo con su tutor, si lo
   * tiene. Se permite en producción con el texto ficticio, porque no recibe ningún dato del menor.
   */
  async registrarMenor({ tutorId: elegido }: RegistroPrevio, sesion: SesionVigente) {
    exigirQuePuedaElegir(elegido, sesion);
    return this.crearConTutor(elegido, sesion, (tx, ahora) =>
      this.identidad.registrarMenor(tx, sesion.usuario.id, ahora),
    );
  }

  /** Registra que el acudiente firmó la autorización. La cuenta sigue en registro previo (RN-05). */
  async registrarAutorizacion(
    estudianteId: string,
    datos: AutorizacionDelAcudiente,
    sesion: SesionVigente,
  ): Promise<void> {
    this.identidad.comprobarQueSePuedeAutorizar();
    await this.enTransaccion(async (tx) => {
      // También quien la registra: guardarla bloquea su fila.
      const registradorId = sesion.usuario.id;
      const estudiante = await this.bloquearEstudiante(tx, estudianteId, sesion, registradorId);
      exigirRegistroPrevio(estudiante);
      await this.identidad.registrarAutorizacionDelAcudiente(
        tx,
        estudianteId,
        datos,
        registradorId,
      );
    });
  }

  /**
   * Recibe el nombre y la edad de un menor y activa su cuenta, en una sola transacción (RN-05). Sin la
   * autorización vigente del acudiente no guarda nada. El código no se puede volver a consultar.
   */
  async activar(estudianteId: string, datos: DatosDeActivacion, sesion: SesionVigente) {
    const nombre = datos.nombre.trim();
    return this.identidad.conCodigoNuevo((codigo) =>
      this.enTransaccion(async (tx) => {
        const estudiante = await this.bloquearEstudiante(tx, estudianteId, sesion);
        exigirRegistroPrevio(estudiante);
        if (!estudiante.tieneAutorizacion) {
          throw new ConflictException(
            'Falta la autorización del acudiente. Pida a un administrador que la registre. No se guardó ' +
              'ningún dato.',
          );
        }
        await this.identidad.activarMenor(tx, estudianteId, { ...datos, nombre }, codigo);
        return { id: estudianteId, nombre, codigo: codigo.texto };
      }),
    );
  }

  /** Una cuenta ficticia, para que el administrador ensaye la sesión guiada (RN-41, RN-44). */
  async crearCuentaDePrueba(datos: DatosDeCuentaDePrueba, { usuario }: SesionVigente) {
    const nombre = datos.nombre.trim();
    return { id: await this.identidad.crearCuentaDePrueba(nombre, usuario.id), nombre };
  }

  /** Crea el vínculo o lo reactiva. No quita a los tutores que el estudiante ya tenga (ADR-0022, sección 3). */
  async asignarTutor(estudianteId: string, tutorId: string, sesion: SesionVigente): Promise<void> {
    await this.enTransaccion(async (tx) => {
      const estudiante = await this.bloquearEstudiante(tx, estudianteId, sesion, tutorId);
      rechazarCuentaDePrueba(estudiante);
      if (tutorId === estudianteId) throw new ConflictException(NO_PUEDE_SER_TUTOR);
      await this.exigirTutorActivo(tx, tutorId);

      const where = { tutorId_estudianteId: { tutorId, estudianteId } };
      const vinculo = await tx.vinculoTutorEstudiante.findUnique({ where });
      if (vinculo?.activo) return;
      const fechaAsignacion = new Date();
      await tx.vinculoTutorEstudiante.upsert({
        where,
        create: { tutorId, estudianteId, fechaAsignacion },
        update: { activo: true, fechaAsignacion },
      });
    });
  }

  /**
   * El estudiante deja de ser propio de ese tutor (RN-21). La fila queda, inactiva. Para un administrador, no
   * es un error que el vínculo no exista o ya haya terminado.
   */
  async terminarVinculo(
    estudianteId: string,
    tutorId: string,
    sesion: SesionVigente,
  ): Promise<void> {
    if (!esAdministrador(sesion.roles) && tutorId !== sesion.usuario.id) {
      throw new ForbiddenException('Solo puede terminar su propio vínculo con el estudiante.');
    }
    await this.enTransaccion(async (tx) => {
      await this.bloquearEstudiante(tx, estudianteId, sesion);
      await tx.vinculoTutorEstudiante.updateMany({
        where: { tutorId, estudianteId, activo: true },
        data: { activo: false },
      });
    });
  }

  /** Reemplaza el código del estudiante. El nuevo no se puede volver a consultar (RN-06). */
  async regenerarCodigo(estudianteId: string, sesion: SesionVigente): Promise<{ codigo: string }> {
    return this.identidad.conCodigoNuevo((codigo) =>
      this.enTransaccion(async (tx) => {
        const estudiante = await this.bloquearEstudiante(tx, estudianteId, sesion);
        rechazarCuentaDePrueba(estudiante);
        if (estudiante.estado === 'REGISTRO_PREVIO') {
          throw new ConflictException(
            'El estudiante todavía no tiene la cuenta activa. Actívela primero.',
          );
        }
        await this.identidad.cambiarCodigo(tx, estudianteId, codigo);
        return { codigo: codigo.texto };
      }),
    );
  }

  /** Todos para un administrador. Para un tutor, solo los que tienen un vínculo activo con él. */
  async estudiantes({ usuario, roles }: SesionVigente): Promise<EstudianteVisible[]> {
    return esAdministrador(roles) ? this.todos() : this.propios(usuario.id);
  }

  /** Tras esperar un bloqueo, cada consulta ve lo que confirmó la otra transacción. */
  private enTransaccion<T>(trabajo: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(trabajo, { isolationLevel: 'ReadCommitted' });
  }

  /**
   * Crea una cuenta y la vincula con el tutor que la crea, o con el que elija el administrador, en la misma
   * transacción. Antes se comprueba con `exigirQuePuedaElegir`.
   */
  private crearConTutor<T extends { id: string }>(
    elegido: string | undefined,
    { usuario, roles }: SesionVigente,
    crear: (tx: Prisma.TransactionClient, ahora: Date) => Promise<T>,
  ): Promise<T> {
    return this.enTransaccion(async (tx) => {
      // También quien crea la cuenta, porque guardarla bloquea su fila. Si se dejara para entonces, dos
      // creaciones con el mismo código podrían esperarse entre ellas.
      await this.identidad.bloquear(tx, elegido ? [usuario.id, elegido] : [usuario.id]);
      if (elegido) await this.exigirTutorActivo(tx, elegido);
      const ahora = new Date();
      const cuenta = await crear(tx, ahora);
      const tutorId = esAdministrador(roles) ? elegido : usuario.id;
      if (tutorId) {
        await tx.vinculoTutorEstudiante.create({
          data: { tutorId, estudianteId: cuenta.id, fechaAsignacion: ahora },
        });
      }
      return cuenta;
    });
  }

  /**
   * Bloquea al estudiante, y a la otra cuenta que use la operación, y comprueba que la sesión pueda usarlo. Todo
   * cambio de sus vínculos, su código, su autorización o su estado pasa por aquí, así que ninguno ocurre a la
   * vez que otro. El `404` es el mismo si no existe y si es ajeno: no lo revela.
   */
  private async bloquearEstudiante(
    tx: Prisma.TransactionClient,
    id: string,
    { usuario, roles }: SesionVigente,
    otraCuentaId?: string,
  ): Promise<Estudiante> {
    await this.identidad.bloquear(tx, otraCuentaId ? [id, otraCuentaId] : [id]);
    const [estudiante] = await this.identidad.estudiantes([id], new Date(), tx);
    const puedeUsarlo = esAdministrador(roles) || (await this.esPropio(tx, id, usuario.id));
    if (!estudiante || !puedeUsarlo) throw new NotFoundException(NO_ENCONTRADO);
    return estudiante;
  }

  private async esPropio(
    tx: Prisma.TransactionClient,
    estudianteId: string,
    tutorId: string,
  ): Promise<boolean> {
    const where = { tutorId, estudianteId, activo: true };
    return (await tx.vinculoTutorEstudiante.count({ where })) > 0;
  }

  /** La cuenta del tutor ya debe estar bloqueada. */
  private async exigirTutorActivo(tx: Prisma.TransactionClient, tutorId: string): Promise<void> {
    if (!(await this.identidad.esTutorActivo(tx, tutorId))) {
      throw new ConflictException(NO_PUEDE_SER_TUTOR);
    }
  }

  private async propios(tutorId: string): Promise<EstudianteVisible[]> {
    // Las dos consultas ven el mismo instante. Si no, quien acaba de perder el vínculo podría recibir el
    // nombre de un menor que se activó después.
    const estudiantes = await this.prisma.$transaction(
      async (tx) => {
        const vinculos = await tx.vinculoTutorEstudiante.findMany({
          where: { tutorId, activo: true },
          select: { estudianteId: true },
        });
        const ids = vinculos.map(({ estudianteId }) => estudianteId);
        return this.identidad.estudiantes(ids, new Date(), tx);
      },
      { isolationLevel: 'RepeatableRead' },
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

/** Solo la usa un administrador, en sesiones de prueba (RN-41). */
function rechazarCuentaDePrueba({ esCuentaDePrueba }: Estudiante): void {
  if (esCuentaDePrueba) {
    throw new ConflictException('Es una cuenta de prueba: no lleva tutor ni código.');
  }
}

function exigirRegistroPrevio({ estado }: Estudiante): void {
  if (estado !== 'REGISTRO_PREVIO') {
    throw new ConflictException('Esa cuenta no es un registro previo. No se cambió nada.');
  }
}

/** Quien crea una cuenta solo elige el tutor si es administrador. */
function exigirQuePuedaElegir(elegido: string | undefined, { roles }: SesionVigente): void {
  if (elegido && !esAdministrador(roles)) {
    throw new ForbiddenException('Solo un administrador puede asignar un tutor.');
  }
}

/** Quien tiene los dos roles actúa como administrador. */
const esAdministrador = (roles: SesionVigente['roles']): boolean => roles.includes('ADMINISTRADOR');
