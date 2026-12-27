import {
  GoneException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  type OnModuleDestroy,
} from '@nestjs/common';
import { z } from 'zod';
import { MINUTO } from '../comun/limite.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CorreoService } from './correo.service.js';
import { campoCorreo, crearHuella, faltasDeContrasena, normalizarCorreo } from './credenciales.js';
import { EnlacesService, type Enlace } from './enlaces.service.js';
import { LimitesService } from './limites.service.js';
import { cuentaQueEntraCon, SesionesService } from './sesiones.service.js';

/** Si cambia, cambia también el texto del correo (E4-17). */
const DURACION = 60 * MINUTO;

export const esquemaSolicitud = z
  .strictObject({ correo: campoCorreo })
  .meta({ id: 'SolicitudDeRecuperacion' });

export const esquemaCambio = z
  .strictObject({
    token: z
      .string({ error: 'Falta el enlace. Ábralo otra vez desde el correo.' })
      .min(1, 'Falta el enlace. Ábralo otra vez desde el correo.')
      .meta({ description: 'La parte del enlace que va después de «#».' }),
    contrasena: z
      .string({ error: 'Escriba su contraseña.' })
      .superRefine((texto, contexto) => {
        for (const falta of faltasDeContrasena(texto)) contexto.addIssue(falta);
      })
      .meta({
        description: 'De 8 a 128 caracteres, con al menos una mayúscula y un símbolo.',
        format: 'password',
      }),
  })
  .meta({ id: 'CambioDeContrasena' });
export type CambioDeContrasena = z.infer<typeof esquemaCambio>;

/** Recuperación de la contraseña de tutores y administradores (RF-56, RN-13; ADR-0021, sección 7). */
@Injectable()
export class RecuperacionService implements OnModuleDestroy {
  private readonly registro = new Logger('Recuperación');
  private readonly envios = new Set<Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly enlaces: EnlacesService,
    private readonly sesiones: SesionesService,
    private readonly limites: LimitesService,
    private readonly correo: CorreoService,
  ) {}

  /** Al apagar la API, termina los envíos en curso antes de cerrar la conexión con la base. */
  async onModuleDestroy(): Promise<void> {
    await this.terminarEnvios();
  }

  /**
   * Recibe la solicitud y vuelve de inmediato: ni la respuesta ni su demora dicen si el correo tiene
   * cuenta. La búsqueda y el envío siguen aparte.
   */
  solicitar(correo: string, ip: string): void {
    if (!this.correo.disponible) {
      throw new ServiceUnavailableException(
        'Por ahora no se puede recuperar la contraseña, porque el envío de correos no está ' +
          'disponible. Pida ayuda a un administrador.',
      );
    }
    const normalizado = normalizarCorreo(correo);
    this.limites.contarSolicitud(normalizado, ip);

    const envio = this.enviarEnlace(normalizado)
      // Sin el detalle: el error puede traer el correo o el enlace.
      .catch(() => this.registro.error('No se pudo enviar un enlace de recuperación.'))
      .finally(() => this.envios.delete(envio));
    this.envios.add(envio);
  }

  /** Espera los envíos en curso y los que lleguen mientras espera. Nunca falla. */
  async terminarEnvios(): Promise<void> {
    while (this.envios.size > 0) await Promise.all(this.envios);
  }

  /** Cambia la contraseña y cierra las sesiones abiertas con la anterior. No abre una sesión. */
  async cambiar({ token, contrasena }: CambioDeContrasena, ip: string): Promise<void> {
    const uso = this.limites.reservarUsoDeEnlace(ip);
    let correo: string | null;
    try {
      ({ correo } = await this.usarEnlace(token, contrasena));
    } catch (error) {
      if (error instanceof GoneException) uso.fallar();
      else uso.devolver();
      throw error;
    }
    uso.devolver();
    // Quien usó el enlace ya demostró que el correo es suyo.
    if (correo) this.limites.olvidarFallos(correo);
  }

  private async enviarEnlace(correo: string): Promise<void> {
    const token = await this.prisma.$transaction(
      async (tx) => {
        // Con la cuenta bloqueada, no puede quedar un enlace de una que se suprime a la vez.
        const [cuenta] = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "Usuario" WHERE correo = ${correo} FOR SHARE`;
        if (!cuenta) return undefined;
        const puedeEntrar = await tx.usuario.findUnique({
          where: { id: cuenta.id, ...cuentaQueEntraCon('CONTRASENA') },
          select: { id: true },
        });
        if (!puedeEntrar) return undefined;
        return this.enlaces.emitir(tx, { usuarioId: cuenta.id, duracion: DURACION });
      },
      { isolationLevel: 'ReadCommitted' },
    );
    if (!token) return;
    await this.correo.enviar({
      para: correo,
      asunto: 'Cree una contraseña nueva',
      texto:
        'Recibimos una solicitud para cambiar su contraseña. Abra este enlace para crear una nueva: ' +
        `${this.enlaces.direccion(token)}. Sirve una sola vez, durante 1 hora. Si no la pidió, no haga ` +
        'nada: su contraseña sigue igual.',
    });
  }

  /**
   * Comprueba el enlace dos veces: antes de Argon2id, para no calcularlo en vano, y con la cuenta
   * bloqueada. Así, dos usos simultáneos no cambian la contraseña dos veces, y una entrada simultánea
   * con la anterior queda antes, y su sesión se borra, o después, y falla.
   */
  private async usarEnlace(token: string, contrasena: string): Promise<Enlace> {
    const visto = await this.enlaces.buscar(token, new Date(), this.prisma);
    if (!visto) throw enlaceSinEfecto();
    const contrasenaHash = await crearHuella(contrasena);

    return this.prisma.$transaction(
      async (tx) => {
        const { usuarioId } = visto;
        await tx.$queryRaw`SELECT id FROM "Usuario" WHERE id = ${usuarioId}::uuid FOR UPDATE`;
        const ahora = new Date();
        const enlace = await this.enlaces.buscar(token, ahora, tx);
        if (!enlace) throw enlaceSinEfecto();

        await tx.usuario.update({ where: { id: usuarioId }, data: { contrasenaHash } });
        await this.enlaces.invalidarTodos(tx, usuarioId, ahora);
        await this.sesiones.cerrarTodas(tx, { usuarioId, medio: 'CONTRASENA' });
        return enlace;
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }
}

/** El mismo texto en todos los casos: no dice si el enlace existió. */
const enlaceSinEfecto = () => new GoneException('Este enlace ya no sirve. Pida uno nuevo.');
