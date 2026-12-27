import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Contador, LimiteAlcanzado, MINUTO } from '../comun/limite.js';

/** Un intento de entrada con su lugar reservado. Se termina una sola vez, de una de estas formas. */
export interface Intento {
  fallar(): void;
  /** Entró: además, olvida los fallos de ese correo con esa IP. */
  acertar(): void;
  /** No fue un fallo, pero tampoco una entrada. */
  devolver(): void;
}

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
  /** Sin esto, un correo o una IP quedarían en memoria hasta que volvieran a usarse. */
  private readonly limpieza = setInterval(() => this.limpiar(), MINUTO).unref();

  onModuleDestroy(): void {
    clearInterval(this.limpieza);
  }

  /** Cuenta una petición a una operación pública, o la rechaza con 429. */
  contarPeticion(operacion: string, ip: string): void {
    const clave = `${ip} ${operacion}`;
    const ahora = Date.now();
    const espera = this.peticiones.espera(clave, ahora);
    if (espera > 0) throw new LimiteAlcanzado('demasiadas solicitudes', espera);
    this.peticiones.anotar(clave, ahora);
  }

  /**
   * Reserva un intento de entrada antes de comprobar la contraseña, o lo rechaza con 429. Así, las
   * entradas simultáneas no superan los límites. No espera nada entre mirar y reservar.
   */
  reservarIntento(correo: string, ip: string): Intento {
    const correoEIp = `${ip} ${correo}`;
    const claves: [Contador, string][] = [
      [this.fallosPorCorreoEIp, correoEIp],
      [this.fallosPorCorreo, correo],
      [this.fallosPorIp, ip],
    ];
    const ahora = Date.now();
    const espera = Math.max(...claves.map(([contador, clave]) => contador.espera(clave, ahora)));
    if (espera > 0) throw new LimiteAlcanzado('demasiados intentos', espera);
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
      acertar: () => {
        devolver();
        this.fallosPorCorreoEIp.reiniciar(correoEIp);
      },
    };
  }

  private limpiar(): void {
    const contadores = [
      this.peticiones,
      this.fallosPorCorreoEIp,
      this.fallosPorCorreo,
      this.fallosPorIp,
    ];
    for (const contador of contadores) contador.limpiar(Date.now());
  }
}
