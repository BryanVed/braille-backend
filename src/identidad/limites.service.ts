import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Contador, LimiteAlcanzado, MINUTO, type Motivo } from '../comun/limite.js';

/** Un lugar reservado mientras se sabe si algo falla. Se termina una sola vez, de una de estas formas. */
export interface Lugar {
  fallar(): void;
  /** No fue un fallo. */
  devolver(): void;
}

export interface Intento extends Lugar {
  /** Entró: además, olvida los fallos de ese correo con esa IP. */
  acertar(): void;
}

type Claves = [Contador, string][];

/**
 * Límites de la API (RNF-06). Viven en la memoria de este proceso: se reinician con la API, y cada copia
 * tendría los suyos. La IP es la de la conexión: detrás de un proxy sería la misma para todos, y eso lo
 * resuelve el ADR de despliegue.
 */
@Injectable()
export class LimitesService implements OnModuleDestroy {
  private readonly peticiones = new Contador(120, MINUTO);
  private readonly fallosPorCorreoEIp = new Contador(5, 15 * MINUTO);
  private readonly fallosPorCorreo = new Contador(20, 60 * MINUTO);
  private readonly fallosPorIp = new Contador(50, 15 * MINUTO);
  private readonly solicitudesPorCorreo = new Contador(3, 60 * MINUTO);
  private readonly solicitudesPorIp = new Contador(20, 60 * MINUTO);
  private readonly enlacesFallidosPorIp = new Contador(20, 60 * MINUTO);
  /** Sin esto, un correo o una IP quedarían en memoria hasta que volvieran a usarse. */
  private readonly limpieza = setInterval(() => this.limpiar(), MINUTO).unref();

  onModuleDestroy(): void {
    clearInterval(this.limpieza);
  }

  /** Cuenta una petición a una operación pública, o la rechaza con 429. */
  contarPeticion(operacion: string, ip: string): void {
    this.contar([[this.peticiones, `${ip} ${operacion}`]]);
  }

  /** Cuenta una solicitud de recuperación, exista o no la cuenta, o la rechaza con 429. */
  contarSolicitud(correo: string, ip: string): void {
    this.contar([
      [this.solicitudesPorCorreo, correo],
      [this.solicitudesPorIp, ip],
    ]);
  }

  /**
   * Reserva un intento de entrada antes de comprobar la contraseña, o lo rechaza con 429. Así, las
   * entradas simultáneas no superan los límites.
   */
  reservarIntento(correo: string, ip: string): Intento {
    const correoEIp = claveDe(correo, ip);
    const lugar = this.reservar('demasiados intentos', [
      [this.fallosPorCorreoEIp, correoEIp],
      [this.fallosPorCorreo, correo],
      [this.fallosPorIp, ip],
    ]);
    return {
      ...lugar,
      acertar: () => {
        lugar.devolver();
        this.fallosPorCorreoEIp.reiniciar(correoEIp);
      },
    };
  }

  /** Lo mismo con el uso de un enlace, antes de buscarlo. */
  reservarUsoDeEnlace(ip: string): Lugar {
    return this.reservar('demasiadas solicitudes', [[this.enlacesFallidosPorIp, ip]]);
  }

  /**
   * Olvida los fallos de entrada de un correo desde cualquier IP, después de cambiar su contraseña. No
   * toca los de la IP. Una entrada en curso conserva su lugar.
   */
  olvidarFallos(correo: string): void {
    this.fallosPorCorreo.reiniciar(correo);
    this.fallosPorCorreoEIp.reiniciarDonde((clave) => clave.endsWith(claveDe(correo, '')));
  }

  private contar(claves: Claves): void {
    const ahora = Date.now();
    exigirLugar('demasiadas solicitudes', claves, ahora);
    for (const [contador, clave] of claves) contador.anotar(clave, ahora);
  }

  /** No espera nada entre mirar y reservar. */
  private reservar(motivo: Motivo, claves: Claves): Lugar {
    const ahora = Date.now();
    exigirLugar(motivo, claves, ahora);
    for (const [contador, clave] of claves) contador.reservar(clave, ahora);

    const devolver = () => {
      for (const [contador, clave] of claves) contador.liberar(clave);
    };
    return {
      devolver,
      fallar: () => {
        devolver();
        for (const [contador, clave] of claves) contador.anotar(clave, Date.now());
      },
    };
  }

  private limpiar(): void {
    const contadores = [
      this.peticiones,
      this.fallosPorCorreoEIp,
      this.fallosPorCorreo,
      this.fallosPorIp,
      this.solicitudesPorCorreo,
      this.solicitudesPorIp,
      this.enlacesFallidosPorIp,
    ];
    for (const contador of contadores) contador.limpiar(Date.now());
  }
}

/** Ni la IP ni el correo tienen espacios. */
const claveDe = (correo: string, ip: string): string => `${ip} ${correo}`;

/** Rechaza con 429 si algún contador está lleno. Informa la espera más larga. */
function exigirLugar(motivo: Motivo, claves: Claves, ahora: number): void {
  const espera = Math.max(...claves.map(([contador, clave]) => contador.espera(clave, ahora)));
  if (espera > 0) throw new LimiteAlcanzado(motivo, espera);
}
