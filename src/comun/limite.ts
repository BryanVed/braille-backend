import { HttpException, HttpStatus } from '@nestjs/common';

export const MINUTO = 60_000;

export type Motivo = 'demasiados intentos' | 'demasiadas solicitudes';

/** 429 con el tiempo que falta. `FiltroProblemDetails` lo envía también en `Retry-After`. */
export class LimiteAlcanzado extends HttpException {
  readonly segundos: number;

  constructor(motivo: Motivo, espera: number) {
    const minutos = Math.ceil(espera / MINUTO);
    super(
      `Hubo ${motivo}. Espere ${minutos} ${minutos === 1 ? 'minuto' : 'minutos'} y vuelva a intentarlo.`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
    this.segundos = Math.ceil(espera / 1000);
  }
}

interface Cuenta {
  veces: number;
  /** Intentos que ocupan un lugar mientras se sabe si fallan. */
  enCurso: number;
  vence: number;
}

/**
 * Cuenta por clave, en memoria, hasta un máximo por plazo. El plazo corre desde la primera vez que se
 * anota y no se alarga con las siguientes. Las horas van en milisegundos.
 */
export class Contador {
  private readonly cuentas = new Map<string, Cuenta>();

  constructor(
    private readonly maximo: number,
    private readonly plazo: number,
  ) {}

  get tamano(): number {
    return this.cuentas.size;
  }

  /** Lo que falta para que haya un lugar, o 0 si ya lo hay. */
  espera(clave: string, ahora: number): number {
    const cuenta = this.cuentas.get(clave);
    if (!cuenta) return 0;
    this.renovar(cuenta, ahora);
    return cuenta.veces + cuenta.enCurso >= this.maximo ? cuenta.vence - ahora : 0;
  }

  /** Ocupa un lugar. Quien lo reserva debe liberarlo siempre. */
  reservar(clave: string, ahora: number): void {
    this.obtener(clave, ahora).enCurso++;
  }

  liberar(clave: string): void {
    const cuenta = this.cuentas.get(clave);
    if (!cuenta) return;
    cuenta.enCurso--;
    this.quitarSiVacia(clave, cuenta);
  }

  anotar(clave: string, ahora: number): void {
    const cuenta = this.obtener(clave, ahora);
    if (cuenta.veces === 0) cuenta.vence = ahora + this.plazo;
    cuenta.veces++;
  }

  /** Olvida lo anotado. Lo que está en curso sigue ocupando su lugar. */
  reiniciar(clave: string): void {
    const cuenta = this.cuentas.get(clave);
    if (!cuenta) return;
    cuenta.veces = 0;
    this.quitarSiVacia(clave, cuenta);
  }

  /** Lo mismo con todas las claves que cumplan la condición. */
  reiniciarDonde(cumple: (clave: string) => boolean): void {
    for (const clave of this.cuentas.keys()) if (cumple(clave)) this.reiniciar(clave);
  }

  /** Quita de la memoria lo que ya venció. */
  limpiar(ahora: number): void {
    for (const [clave, cuenta] of this.cuentas) {
      this.renovar(cuenta, ahora);
      this.quitarSiVacia(clave, cuenta);
    }
  }

  private obtener(clave: string, ahora: number): Cuenta {
    const cuenta = this.cuentas.get(clave) ?? { veces: 0, enCurso: 0, vence: ahora + this.plazo };
    this.renovar(cuenta, ahora);
    this.cuentas.set(clave, cuenta);
    return cuenta;
  }

  /** Al cumplirse el plazo, empieza otro. */
  private renovar(cuenta: Cuenta, ahora: number): void {
    if (cuenta.vence > ahora) return;
    cuenta.veces = 0;
    cuenta.vence = ahora + this.plazo;
  }

  private quitarSiVacia(clave: string, { veces, enCurso }: Cuenta): void {
    if (veces === 0 && enCurso === 0) this.cuentas.delete(clave);
  }
}
