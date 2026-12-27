import { ForbiddenException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { z } from 'zod';
import type { SesionVigente } from '../comun/acceso.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  coincide,
  faltaDeLargoMaximo,
  faltasDeCorreo,
  HUELLA_DE_RELLENO,
  normalizarCorreo,
} from './credenciales.js';
import { LimitesService } from './limites.service.js';
import { SesionesService } from './sesiones.service.js';

/** Al entrar no se aplica la regla de creación de la contraseña: solo el largo que admite el sistema. */
export const esquemaEntrada = z
  .strictObject({
    correo: z
      .string({ error: 'Escriba su correo.' })
      .superRefine((texto, contexto) => {
        for (const falta of faltasDeCorreo(normalizarCorreo(texto))) contexto.addIssue(falta);
      })
      .meta({
        description:
          'Un correo de hasta 254 caracteres. No distingue mayúsculas ni los espacios alrededor.',
        example: 'nombre@ejemplo.com',
      }),
    contrasena: z
      .string({ error: 'Escriba su contraseña.' })
      .min(1, 'Escriba su contraseña.')
      .superRefine((texto, contexto) => {
        for (const falta of faltaDeLargoMaximo(texto)) contexto.addIssue(falta);
      })
      .meta({
        description: 'Tal como se escribió, con sus espacios. Admite hasta 128 caracteres.',
        format: 'password',
      }),
  })
  .meta({ id: 'DatosDeEntrada' });
export type DatosDeEntrada = z.infer<typeof esquemaEntrada>;

export interface SesionAbierta {
  token: string;
  sesion: SesionVigente;
}

/** Entrada con correo y contraseña de tutores y administradores (RF-56, RN-12; ADR-0021, sección 6). */
@Injectable()
export class EntradaService {
  private readonly registro = new Logger('Entrada');

  constructor(
    private readonly prisma: PrismaService,
    private readonly sesiones: SesionesService,
    private readonly limites: LimitesService,
  ) {}

  /** Abre una sesión y borra la que traía el navegador. Si no se puede entrar, no cambia ninguna. */
  async entrar(
    { correo, contrasena }: DatosDeEntrada,
    ip: string,
    tokenAnterior?: string,
  ): Promise<SesionAbierta> {
    const normalizado = normalizarCorreo(correo);
    const intento = this.limites.reservarIntento(normalizado, ip);
    let abierta: SesionAbierta;
    try {
      const cuenta = await this.comprobar(normalizado, contrasena);
      abierta = await this.abrirSesion(cuenta, tokenAnterior);
    } catch (error) {
      // Todo 401 cuenta como fallo, también con la contraseña correcta de una cuenta que no puede entrar:
      // si no, la falta de límite la delataría.
      if (error instanceof UnauthorizedException) intento.fallar();
      else intento.devolver();
      throw error;
    }
    intento.acertar();
    await this.borrarVencidas();
    return abierta;
  }

  /** Fuera de la transacción, porque Argon2id es lento a propósito. Calcula siempre una sola huella. */
  private async comprobar(correo: string, contrasena: string) {
    const cuenta = await this.prisma.usuario.findUnique({
      where: { correo },
      select: { id: true, contrasenaHash: true, estadoCuenta: true },
    });
    const huella = cuenta?.contrasenaHash;
    const esCorrecta = await coincide(huella ?? HUELLA_DE_RELLENO, contrasena);
    if (!huella || !esCorrecta) throw datosIncorrectos();
    if (cuenta.estadoCuenta === 'PENDIENTE_APROBACION') {
      throw new ForbiddenException(
        'Su cuenta sigue pendiente de aprobación. Todavía no da acceso a estudiantes.',
      );
    }
    return { usuarioId: cuenta.id, huella };
  }

  /**
   * Con la cuenta bloqueada, comprueba otra vez la huella, el estado y los roles. Un cambio de contraseña
   * simultáneo queda antes, y la huella ya no es la misma, o después, y borra esta sesión.
   */
  private abrirSesion(
    { usuarioId, huella }: { usuarioId: string; huella: string },
    tokenAnterior: string | undefined,
  ): Promise<SesionAbierta> {
    return this.prisma.$transaction(
      async (tx) => {
        const [cuenta] = await tx.$queryRaw<{ huella: string | null }[]>`
          SELECT contrasena_hash AS huella FROM "Usuario" WHERE id = ${usuarioId}::uuid FOR SHARE`;
        if (cuenta?.huella !== huella) throw datosIncorrectos();

        const ahora = new Date();
        const token = await this.sesiones.abrir(tx, { usuarioId, medio: 'CONTRASENA' }, ahora);
        const sesion = token && (await this.sesiones.buscar(token, ahora, tx));
        if (!sesion) throw datosIncorrectos();
        if (tokenAnterior) await this.sesiones.cerrar(tokenAnterior, tx);
        return { token, sesion };
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }

  /** La entrada ya terminó bien: si la limpieza falla, la hará la siguiente. */
  private async borrarVencidas(): Promise<void> {
    try {
      await this.sesiones.borrarVencidas();
    } catch {
      // Sin el detalle: el mensaje de la base puede traer datos personales.
      this.registro.warn('No se pudieron borrar las sesiones vencidas.');
    }
  }
}

/** El mismo texto en todos los casos: no dice si el correo existe (RN-12). */
const datosIncorrectos = () =>
  new UnauthorizedException(
    'El correo o la contraseña no son correctos. Revise los datos y vuelva a intentarlo.',
  );
