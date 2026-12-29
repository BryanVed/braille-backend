import { UnprocessableEntityException } from '@nestjs/common';
import type { ErrorDeCampo } from './validacion.pipe.js';

/**
 * 422: los datos tienen la forma esperada, pero no coinciden con los del sistema. `FiltroProblemDetails` envía el
 * mensaje y, en `errores`, el dato que no coincide.
 */
export class DatosIncoherentes extends UnprocessableEntityException {
  constructor(
    mensaje: string,
    readonly errores: ErrorDeCampo[],
  ) {
    super(mensaje);
  }
}
