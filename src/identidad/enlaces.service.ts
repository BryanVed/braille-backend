import { Inject, Injectable } from '@nestjs/common';
import { CONFIGURACION, type Configuracion } from '../config/configuracion.js';
import type { Prisma } from '../generated/prisma/client.js';
import { cuentaQueEntraCon } from './sesiones.service.js';
import { crearToken, huellaDeToken } from './token.js';

/** Página del sitio que lee el token y lo envía en el cuerpo de la petición. */
const PAGINA = '/crear-contrasena';

export interface Enlace {
  usuarioId: string;
  correo: string | null;
}

/**
 * Enlaces de un solo uso para crear una contraseña (RN-13). La tabla guarda solo la huella del token. Es
 * interno de `identidad`.
 */
@Injectable()
export class EnlacesService {
  private readonly origen: string;

  constructor(@Inject(CONFIGURACION) { origenesWeb }: Configuracion) {
    this.origen = origenesWeb[0]!;
  }

  /** Devuelve el token, que no se puede volver a consultar. La duración va en milisegundos. */
  async emitir(
    tx: Prisma.TransactionClient,
    { usuarioId, duracion }: { usuarioId: string; duracion: number },
    ahora = new Date(),
  ): Promise<string> {
    const token = crearToken();
    await tx.tokenRecuperacion.create({
      data: {
        usuarioId,
        proposito: 'RECUPERAR_CONTRASENA',
        tokenHash: huellaDeToken(token),
        creadoEn: ahora,
        expiraEn: new Date(ahora.getTime() + duracion),
      },
    });
    return token;
  }

  /** El token va después de `#`: el navegador no envía esa parte a ningún servidor. */
  direccion(token: string): string {
    return `${this.origen}${PAGINA}#${token}`;
  }

  /** El enlace, si todavía sirve y su cuenta puede entrar con contraseña. Al vencer, ya no sirve. */
  async buscar(
    token: string,
    ahora: Date,
    db: Prisma.TransactionClient,
  ): Promise<Enlace | undefined> {
    const enlace = await db.tokenRecuperacion.findUnique({
      where: {
        tokenHash: huellaDeToken(token),
        proposito: 'RECUPERAR_CONTRASENA',
        usadoEn: null,
        expiraEn: { gt: ahora },
        usuario: cuentaQueEntraCon('CONTRASENA'),
      },
      select: { usuarioId: true, usuario: { select: { correo: true } } },
    });
    return enlace ? { usuarioId: enlace.usuarioId, correo: enlace.usuario.correo } : undefined;
  }

  /** Deja sin efecto todos los de la cuenta, también el que se acaba de usar. */
  async invalidarTodos(
    tx: Prisma.TransactionClient,
    usuarioId: string,
    ahora: Date,
  ): Promise<void> {
    await tx.tokenRecuperacion.updateMany({
      where: { usuarioId, usadoEn: null },
      data: { usadoEn: ahora },
    });
  }
}
