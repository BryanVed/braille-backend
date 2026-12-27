import { Controller, Get } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '../comun/acceso.js';
import { IdentidadService } from './identidad.service.js';

export class Tutor {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Ana' })
  nombre!: string;

  @ApiProperty({ type: String, nullable: true, example: 'nombre@ejemplo.com' })
  correo!: string | null;
}

@ApiTags('usuarios')
@Controller('tutores')
export class TutoresController {
  constructor(private readonly identidad: IdentidadService) {}

  @Get()
  @Roles('ADMINISTRADOR')
  @ApiOperation({
    summary: 'Lista los tutores con cuenta activa, por nombre',
    description:
      'Son los que se pueden asignar a un estudiante. El correo distingue a dos personas con el mismo nombre.',
  })
  @ApiOkResponse({ type: [Tutor], description: 'Puede estar vacía.' })
  @ApiForbiddenResponse({ description: 'La sesión no es de un administrador (Problem Details).' })
  listar(): Promise<Tutor[]> {
    return this.identidad.tutores();
  }
}
