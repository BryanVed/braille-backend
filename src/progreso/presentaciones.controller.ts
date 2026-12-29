import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Roles, SesionActual, type SesionVigente } from '../comun/acceso.js';
import { esquemaPresentacion, type DatosDeLaPresentacion } from './presentacion.js';
import { PresentacionesService } from './presentaciones.service.js';
import { CONTENIDO_DEL_CONFLICTO, CONTENIDO_INCOHERENTE } from './problemas.js';
import { SIN_PRACTICA, SIN_ROL } from './sesiones-practica.controller.js';
import { campoPracticaId } from './sesiones-practica.service.js';

/** Los signos presentados en una práctica guiada. */
@ApiTags('sesiones-practica')
@Controller('sesiones-practica/:id/presentaciones')
export class PresentacionesController {
  constructor(private readonly presentaciones: PresentacionesService) {}

  @Post()
  @HttpCode(204)
  @Roles('TUTOR', 'ADMINISTRADOR')
  @ApiOperation({
    summary: 'Anota que un signo ya se presentó, en una práctica que abrió la misma persona',
    description:
      'El sitio avisa cuando el dispositivo confirmó la letra o el punto y terminó la narración. Va en la misma ' +
      'cola de los intentos, en orden. No se califica. Al presentar todos los signos, la lectura del módulo ' +
      'queda completa. Cuenta como uso de la práctica cuando ocurrió, y extiende la sesión de acceso. Repetirlo ' +
      'no cambia el avance.',
  })
  @ApiNoContentResponse({ description: 'El signo está presentado, ahora o desde antes.' })
  @ApiBadRequestResponse({
    description:
      'Falta un dato, no tiene el formato esperado o se envió otro. El sitio no lo reenvía (Problem Details).',
  })
  @ApiForbiddenResponse({ description: SIN_ROL })
  @ApiNotFoundResponse({ description: SIN_PRACTICA })
  @ApiConflictResponse({
    description:
      'No se anotó: es de después del fin de la práctica. La cerraron, la abrieron en otro lugar o pasó una ' +
      'hora sin uso (Problem Details).',
    content: CONTENIDO_DEL_CONFLICTO,
  })
  @ApiUnprocessableEntityResponse({
    description:
      'No se anotó: el signo no es del módulo o el tiempo está en el futuro. El sitio lo descarta y la práctica ' +
      'sigue (Problem Details).',
    content: CONTENIDO_INCOHERENTE,
  })
  guardar(
    @Param('id', { schema: campoPracticaId }) id: string,
    @Body({ schema: esquemaPresentacion }) datos: DatosDeLaPresentacion,
    @SesionActual() { usuario }: SesionVigente,
  ): Promise<void> {
    return this.presentaciones.guardar(id, usuario.id, datos);
  }
}
