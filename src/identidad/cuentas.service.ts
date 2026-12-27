import { ConflictException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { MINUTO } from '../comun/limite.js';
import { CONFIGURACION, type Configuracion } from '../config/configuracion.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AUTORIZACION_DATOS } from './autorizacion-datos.js';
import { CorreoService } from './correo.service.js';
import { crearCampoCorreo, normalizarCorreo } from './credenciales.js';
import { EnlacesService } from './enlaces.service.js';
import { faltasDeNombre, guardarCuenta } from './guardar-cuenta.js';

/** Si cambia, cambia también el texto del correo (E4-17). */
const DURACION = 24 * 60 * MINUTO;

// Los escucha el administrador: los datos son de otra persona.
const SIN_NOMBRE = 'Escriba el nombre de la persona.';
const SIN_CORREO = 'Escriba el correo de la persona.';
const SIN_CONFIRMAR = 'Confirme que la persona autorizó el tratamiento de sus datos.';
const OTRA_VERSION =
  'El texto de la autorización cambió. Revíselo con la persona y vuelva a intentarlo.';

export const esquemaCuenta = z
  .strictObject({
    nombre: z
      .string({ error: SIN_NOMBRE })
      .superRefine((texto, contexto) => {
        for (const falta of faltasDeNombre(texto.trim(), SIN_NOMBRE)) contexto.addIssue(falta);
        // PostgreSQL no guarda el carácter nulo, y los demás no se escuchan.
        if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(texto.trim()))
          contexto.addIssue('Quite las tabulaciones y los saltos de línea.');
      })
      .meta({
        description: 'Hasta 100 caracteres. No cuentan los espacios alrededor.',
        example: 'Ana',
      }),
    correo: crearCampoCorreo(SIN_CORREO),
    rol: z.enum(['TUTOR', 'ADMINISTRADOR'], { error: 'Elija un rol: tutor o administrador.' }),
    autorizacion: z
      .strictObject(
        {
          confirmada: z.literal(true, { error: SIN_CONFIRMAR }).meta({
            description: 'La persona ya autorizó el tratamiento de sus datos personales.',
          }),
          version: z
            .string({ error: OTRA_VERSION })
            .refine((version) => version === AUTORIZACION_DATOS.version, OTRA_VERSION)
            .meta({ description: 'La del texto que autorizó la persona. Debe ser la vigente.' }),
        },
        // Un campo de más conserva su propio mensaje.
        { error: ({ code }) => (code === 'invalid_type' ? SIN_CONFIRMAR : undefined) },
      )
      .meta({ description: 'Autorización de tratamiento de datos personales (Ley 1581 de 2012).' }),
  })
  .meta({ id: 'DatosDeCuenta' });
export type DatosDeCuenta = z.infer<typeof esquemaCuenta>;

/** Creación de cuentas de tutores y administradores por un administrador (RF-56, RN-11). */
@Injectable()
export class CuentasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly enlaces: EnlacesService,
    private readonly correo: CorreoService,
    @Inject(CONFIGURACION) private readonly configuracion: Configuracion,
  ) {}

  /**
   * Crea la cuenta activa, sin contraseña: la persona la crea con el enlace que recibe en su correo. El
   * enlace no se devuelve, para que el administrador no pueda usarlo. Si falla el envío, la cuenta queda
   * creada y la persona puede pedir otro enlace.
   */
  async crear({ nombre, correo, rol, autorizacion }: DatosDeCuenta, administradorId: string) {
    this.comprobarQueSePuede();
    const cuenta = { nombre: nombre.trim(), correo: normalizarCorreo(correo) };

    const { id, token } = await this.prisma
      .$transaction(
        async (tx) => {
          const ahora = new Date();
          const { id: rolId } = await tx.rol.findUniqueOrThrow({
            where: { nombre: rol.toLowerCase() },
            select: { id: true },
          });
          const usuarioId = await guardarCuenta(
            tx,
            { ...cuenta, rolId, versionAutorizacion: autorizacion.version, administradorId },
            ahora,
          );
          const enlace = { usuarioId, duracion: DURACION };
          return { id: usuarioId, token: await this.enlaces.emitir(tx, enlace, ahora) };
        },
        { isolationLevel: 'ReadCommitted' },
      )
      .catch((error: unknown) => {
        if (!esCorreoRepetido(error)) throw error;
        throw new ConflictException('Ese correo ya es de otra cuenta. No se creó la cuenta.');
      });

    this.correo.enviarAparte(
      this.enviarEnlace(cuenta.correo, token),
      'No se pudo enviar el enlace de una cuenta nueva.',
    );
    return { id, ...cuenta, rol };
  }

  private comprobarQueSePuede(): void {
    if (!this.correo.disponible) {
      throw new ServiceUnavailableException(
        'Por ahora no se pueden crear cuentas, porque el envío de correos no está disponible. No ' +
          'se creó la cuenta.',
      );
    }
    if (this.configuracion.entorno === 'production' && AUTORIZACION_DATOS.esFicticia) {
      throw new ServiceUnavailableException(
        'Todavía no se pueden crear cuentas: falta el texto definitivo de la autorización de ' +
          'datos. No se creó la cuenta.',
      );
    }
  }

  private enviarEnlace(para: string, token: string): Promise<void> {
    return this.correo.enviar({
      para,
      asunto: 'Cree su contraseña',
      texto:
        'Un administrador creó una cuenta para usted. Abra este enlace para crear su contraseña:\n' +
        `${this.enlaces.direccion(token)}\n` +
        'Sirve una sola vez, durante 24 horas. Si se vence, use la opción de recuperar la ' +
        'contraseña con este mismo correo.',
    });
  }
}

/**
 * Reconoce solo la restricción única del correo, que también decide entre dos creaciones simultáneas.
 * Cualquier otro dato repetido es una falla de la API.
 */
function esCorreoRepetido(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002')
    return false;
  const { driverAdapterError } = (error.meta ?? {}) as {
    driverAdapterError?: { cause?: { constraint?: { index?: string } } };
  };
  return driverAdapterError?.cause?.constraint?.index === 'Usuario_correo_key';
}
