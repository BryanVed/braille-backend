import {
  Body,
  Controller,
  Cookies,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Ip,
  Post,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  COOKIE_DE_SESION,
  Publica,
  Roles,
  SesionActual,
  SinActividad,
  type SesionVigente,
} from '../comun/acceso.js';
import type { NombreRol } from '../comun/roles.js';
import {
  BorrarCookieDeSesion,
  PonerCookieDeSesion,
  type RespuestaConSesion,
} from './cookie-de-sesion.js';
import { EntradaService, esquemaEntrada, type DatosDeEntrada } from './entrada.service.js';
import { SesionesService } from './sesiones.service.js';

const OTRO_ORIGEN = 'La petición viene de un sitio no autorizado (Problem Details).';

export class PersonaDeLaSesion {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Ana' })
  nombre!: string;
}

export class EstadoSesionAcceso {
  @ApiProperty()
  usuario!: PersonaDeLaSesion;

  @ApiProperty({
    enum: ['ESTUDIANTE', 'TUTOR', 'ADMINISTRADOR'],
    isArray: true,
    description: 'Los que permite la credencial con la que entró.',
  })
  roles!: NombreRol[];

  @ApiProperty({
    type: 'integer',
    example: 3600,
    description: 'Segundos que quedan sin actividad. Se puede extender, hasta el límite total.',
  })
  segundosParaInactividad!: number;

  @ApiProperty({
    type: 'integer',
    example: 86400,
    description: 'Segundos que quedan hasta tener que entrar otra vez. No se puede extender.',
  })
  segundosParaLimite!: number;
}

@ApiTags('sesión de acceso')
@Controller('sesion-acceso')
export class SesionAccesoController {
  constructor(
    private readonly sesiones: SesionesService,
    private readonly entrada: EntradaService,
  ) {}

  @Post()
  @Publica()
  @Header('Cache-Control', 'no-store')
  @UseInterceptors(PonerCookieDeSesion)
  @ApiOperation({
    summary: 'Entra con correo y contraseña',
    description:
      'Para tutores y administradores. Cierra la sesión que tenía este navegador. La nueva viaja en la ' +
      'cookie, no en el cuerpo.',
  })
  @ApiCreatedResponse({ type: EstadoSesionAcceso, description: 'La sesión quedó abierta.' })
  @ApiBadRequestResponse({
    description: 'Falta un dato o no tiene el formato esperado (Problem Details).',
  })
  @ApiUnauthorizedResponse({
    description:
      'El correo o la contraseña no son correctos. Responde igual si el correo no existe o si la ' +
      'cuenta no puede entrar (Problem Details).',
  })
  @ApiForbiddenResponse({
    description:
      'La contraseña es correcta, pero la cuenta sigue pendiente de aprobación, o la petición viene ' +
      'de un sitio no autorizado (Problem Details).',
  })
  async entrar(
    @Body({ schema: esquemaEntrada }) datos: DatosDeEntrada,
    @Ip() ip: string,
    @Cookies(COOKIE_DE_SESION) tokenAnterior: string | undefined,
  ): Promise<RespuestaConSesion<EstadoSesionAcceso>> {
    const { token, sesion } = await this.entrada.entrar(datos, ip, tokenAnterior);
    return { token, cuerpo: this.estado(sesion) };
  }

  @Get()
  @Roles('ESTUDIANTE', 'TUTOR', 'ADMINISTRADOR')
  @SinActividad()
  @ApiOperation({
    summary: 'Dice de quién es la sesión y cuánto le queda',
    description: 'No cuenta como actividad: el sitio puede consultarla solo.',
  })
  @ApiOkResponse({ type: EstadoSesionAcceso })
  consultar(@SesionActual() sesion: SesionVigente): EstadoSesionAcceso {
    return this.estado(sesion);
  }

  @Post('renovacion')
  @HttpCode(HttpStatus.OK)
  @Roles('ESTUDIANTE', 'TUTOR', 'ADMINISTRADOR')
  @ApiOperation({
    summary: 'Extiende la sesión por actividad de la persona',
    description: 'No pasa del límite total de 24 horas desde la entrada.',
  })
  @ApiOkResponse({ type: EstadoSesionAcceso })
  @ApiForbiddenResponse({ description: OTRO_ORIGEN })
  renovar(@SesionActual() sesion: SesionVigente): EstadoSesionAcceso {
    // La actividad ya la registró el control de acceso.
    return this.estado(sesion);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Publica()
  @UseInterceptors(BorrarCookieDeSesion)
  @ApiOperation({
    summary: 'Cierra la sesión de este navegador',
    description: 'Responde igual si la sesión ya había vencido.',
  })
  @ApiNoContentResponse({ description: 'La sesión quedó cerrada y la cookie, borrada.' })
  @ApiForbiddenResponse({ description: OTRO_ORIGEN })
  async salir(@Cookies(COOKIE_DE_SESION) token: string | undefined): Promise<void> {
    if (token) await this.sesiones.cerrar(token);
  }

  private estado(sesion: SesionVigente): EstadoSesionAcceso {
    const { usuario, roles } = sesion;
    return { usuario, roles, ...this.sesiones.segundosRestantes(sesion) };
  }
}
