import { Body, Controller, Header, HttpCode, HttpStatus, Ip, Post } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiGoneResponse,
  ApiNoContentResponse,
  ApiOperation,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { z } from 'zod';
import { OTRO_ORIGEN, Publica } from '../comun/acceso.js';
import {
  esquemaCambio,
  esquemaSolicitud,
  RecuperacionService,
  type CambioDeContrasena,
} from './recuperacion.service.js';

const RECIBIDA =
  'Si el correo está registrado, recibirá un enlace para crear una contraseña nueva. ' +
  'El enlace sirve una sola vez y tiene un tiempo límite.';

export class SolicitudRecibida {
  @ApiProperty({ example: RECIBIDA })
  mensaje!: string;
}

@ApiTags('recuperación de la contraseña')
@Controller('recuperacion-contrasena')
export class RecuperacionController {
  constructor(private readonly recuperacion: RecuperacionService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @Publica()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Pide un enlace para crear una contraseña nueva',
    description:
      'Para tutores y administradores. El enlace llega al correo de la cuenta y sirve una sola vez, ' +
      'durante 1 hora.',
  })
  @ApiAcceptedResponse({
    type: SolicitudRecibida,
    description: 'La solicitud se recibió. Responde igual si el correo no tiene una cuenta.',
  })
  @ApiBadRequestResponse({
    description: 'Falta el correo o no tiene el formato esperado (Problem Details).',
  })
  @ApiForbiddenResponse({ description: OTRO_ORIGEN })
  @ApiServiceUnavailableResponse({
    description: 'El envío de correos no está disponible (Problem Details).',
  })
  solicitar(
    @Body({ schema: esquemaSolicitud }) { correo }: z.infer<typeof esquemaSolicitud>,
    @Ip() ip: string,
  ): SolicitudRecibida {
    this.recuperacion.solicitar(correo, ip);
    return { mensaje: RECIBIDA };
  }

  @Post('cambio')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Publica()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Crea la contraseña nueva con el enlace del correo',
    description:
      'Cierra las sesiones abiertas con la contraseña anterior e invalida los demás enlaces de la ' +
      'cuenta. No abre una sesión: la persona entra después con la contraseña nueva.',
  })
  @ApiNoContentResponse({ description: 'La contraseña cambió.' })
  @ApiBadRequestResponse({
    description:
      'Falta un dato o la contraseña no cumple la regla. El enlace sigue sirviendo (Problem Details).',
  })
  @ApiForbiddenResponse({ description: OTRO_ORIGEN })
  @ApiGoneResponse({
    description:
      'El enlace no existe, venció, ya se usó o su cuenta no puede usarlo. Responde igual en todos ' +
      'los casos (Problem Details).',
  })
  cambiar(
    @Body({ schema: esquemaCambio }) datos: CambioDeContrasena,
    @Ip() ip: string,
  ): Promise<void> {
    return this.recuperacion.cambiar(datos, ip);
  }
}
