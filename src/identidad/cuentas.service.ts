import { ConflictException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { esDatoRepetido } from '../comun/dato-repetido.js';
import { MINUTO } from '../comun/limite.js';
import { crearCampoNombre } from '../comun/nombre.js';
import { CONFIGURACION, type Configuracion } from '../config/configuracion.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { exigirTextoDefinitivo } from './autorizacion-datos.js';
import { campoAutorizacion } from './campos-de-cuenta.js';
import { CorreoService } from './correo.service.js';
import { crearCampoCorreo, normalizarCorreo } from './credenciales.js';
import { EnlacesService } from './enlaces.service.js';
import { guardarCuenta } from './guardar-cuenta.js';

/** Si cambia, cambia también el texto del correo (E4-17). */
const DURACION = 24 * 60 * MINUTO;

export const esquemaCuenta = z
  .strictObject({
    nombre: crearCampoNombre('Escriba el nombre de la persona.'),
    correo: crearCampoCorreo('Escriba el correo de la persona.'),
    rol: z.enum(['TUTOR', 'ADMINISTRADOR'], { error: 'Elija un rol: tutor o administrador.' }),
    autorizacion: campoAutorizacion,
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
            {
              ...cuenta,
              rolId,
              versionAutorizacion: autorizacion.version,
              creadorId: administradorId,
            },
            ahora,
          );
          const enlace = { usuarioId, duracion: DURACION };
          return { id: usuarioId, token: await this.enlaces.emitir(tx, enlace, ahora) };
        },
        { isolationLevel: 'ReadCommitted' },
      )
      .catch((error: unknown) => {
        if (!esDatoRepetido(error, 'Usuario_correo_key')) throw error;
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
    exigirTextoDefinitivo(this.configuracion);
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
