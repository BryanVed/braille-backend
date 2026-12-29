import { Body, Controller, Param, Post, UseInterceptors } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Roles, SesionActual, type SesionVigente } from '../comun/acceso.js';
import { EstadoDeCreacion } from './estado-de-creacion.js';
import { esquemaIntento, type DatosDelIntento } from './intento.js';
import { IntentosService } from './intentos.service.js';
import { SIN_PRACTICA, SIN_ROL } from './sesiones-practica.controller.js';
import { campoPracticaId } from './sesiones-practica.service.js';

export class IntentoGuardado {
  @ApiProperty({ format: 'uuid' })
  id!: string;
}

const PROBLEMA = {
  type: { type: 'string', example: 'about:blank' },
  title: { type: 'string' },
  status: { type: 'integer' },
  detail: { type: 'string', description: 'Para leerlo a la persona.' },
  instance: { type: 'string' },
};
const OBLIGATORIOS = ['type', 'title', 'status', 'detail'];

/** Los intentos de una práctica guiada. Los de la práctica autónoma llegan con RF-30. */
@ApiTags('sesiones-practica')
@Controller('sesiones-practica/:id/intentos')
export class IntentosController {
  constructor(private readonly intentos: IntentosService) {}

  @Post()
  @Roles('TUTOR', 'ADMINISTRADOR')
  @UseInterceptors(EstadoDeCreacion)
  @ApiOperation({
    summary: 'Guarda un intento de una práctica que abrió la misma persona',
    description:
      'El sitio envía cada respuesta ya evaluada, de una en una. Si no hay conexión, la guarda y la reenvía ' +
      'después, en el orden en que ocurrió: el mismo `id` no se guarda dos veces. Cuenta como uso de la práctica ' +
      'cuando ocurrió, y extiende la sesión de acceso. También vale después del fin si ocurrió antes, con un ' +
      'minuto de margen. El primero en formación llena el tiempo de cierre de la sesión, si faltaba.',
  })
  @ApiCreatedResponse({ type: IntentoGuardado, description: 'El intento quedó guardado.' })
  @ApiOkResponse({
    type: IntentoGuardado,
    description: 'La petición es una repetición: ya estaba guardado y no cambió nada.',
  })
  @ApiBadRequestResponse({
    description:
      'Falta un dato, no tiene el formato esperado, no va con la actividad o se envió otro. El sitio no lo ' +
      'reenvía (Problem Details).',
  })
  @ApiForbiddenResponse({ description: SIN_ROL })
  @ApiNotFoundResponse({ description: SIN_PRACTICA })
  @ApiConflictResponse({
    description:
      'No se guardó. Con `motivo`, la respuesta es de después del fin de la práctica: la cerraron, la abrieron ' +
      'en otro lugar o pasó una hora sin uso. Sin `motivo`, ese `id` ya tiene otros datos o es de otra práctica: ' +
      'el sitio lo descarta y la práctica sigue (Problem Details).',
    content: {
      'application/problem+json': {
        schema: {
          type: 'object',
          required: OBLIGATORIOS,
          properties: {
            ...PROBLEMA,
            motivo: {
              type: 'string',
              enum: ['PRACTICA_TERMINADA'],
              description: 'Solo si la práctica ya había terminado.',
            },
          },
        },
      },
    },
  })
  @ApiUnprocessableEntityResponse({
    description:
      'No se guardó: el signo no es del módulo o de la actividad, sus puntos o el resultado no son los del ' +
      'sistema, o el tiempo está en el futuro. El sitio lo descarta y la práctica sigue (Problem Details).',
    content: {
      'application/problem+json': {
        schema: {
          type: 'object',
          required: [...OBLIGATORIOS, 'errores'],
          properties: {
            ...PROBLEMA,
            errores: {
              type: 'array',
              items: {
                type: 'object',
                required: ['campo', 'mensaje'],
                properties: { campo: { type: 'string' }, mensaje: { type: 'string' } },
              },
            },
          },
        },
      },
    },
  })
  guardar(
    @Param('id', { schema: campoPracticaId }) id: string,
    @Body({ schema: esquemaIntento }) datos: DatosDelIntento,
    @SesionActual() { usuario }: SesionVigente,
  ): Promise<IntentoGuardado> {
    return this.intentos.guardar(id, usuario.id, datos);
  }
}
