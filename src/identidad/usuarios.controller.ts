import { Body, Controller, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOperation,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Roles, SesionActual, type SesionVigente } from '../comun/acceso.js';
import { CuentasService, esquemaCuenta, type DatosDeCuenta } from './cuentas.service.js';

export class CuentaCreada {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Ana' })
  nombre!: string;

  @ApiProperty({ example: 'nombre@ejemplo.com' })
  correo!: string;

  @ApiProperty({ enum: ['TUTOR', 'ADMINISTRADOR'] })
  rol!: DatosDeCuenta['rol'];
}

@ApiTags('usuarios')
@Controller('usuarios')
export class UsuariosController {
  constructor(private readonly cuentas: CuentasService) {}

  @Post()
  @Roles('ADMINISTRADOR')
  @ApiOperation({
    summary: 'Crea la cuenta de un tutor o de otro administrador',
    description:
      'La cuenta queda activa y sin contraseña. La persona recibe en su correo un enlace de un solo ' +
      'uso, que dura 24 horas, para crearla. La respuesta no lo incluye.',
  })
  @ApiCreatedResponse({ type: CuentaCreada, description: 'La cuenta quedó creada.' })
  @ApiBadRequestResponse({
    description:
      'Falta un dato, no tiene el formato esperado o la autorización no es la vigente (Problem Details).',
  })
  @ApiForbiddenResponse({
    description:
      'La sesión no es de un administrador, o la petición viene de un sitio no autorizado (Problem ' +
      'Details).',
  })
  @ApiConflictResponse({ description: 'El correo ya es de otra cuenta (Problem Details).' })
  @ApiServiceUnavailableResponse({
    description:
      'El envío de correos no está disponible, o falta el texto definitivo de la autorización ' +
      '(Problem Details).',
  })
  crear(
    @Body({ schema: esquemaCuenta }) datos: DatosDeCuenta,
    @SesionActual() { usuario }: SesionVigente,
  ): Promise<CuentaCreada> {
    return this.cuentas.crear(datos, usuario.id);
  }
}
