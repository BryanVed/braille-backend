import { Body, Controller, Get, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Roles, SesionActual, type SesionVigente } from '../comun/acceso.js';
import type { DatosDeEstudiante } from '../identidad/identidad.service.js';
import { esquemaEstudiante, GruposService } from './grupos.service.js';

export class EstudianteCreado {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Ana' })
  nombre!: string;

  @ApiProperty({
    pattern: '^[0-9]{6}$',
    description:
      'Código de acceso, como texto. Se muestra solo aquí: no se puede volver a consultar.',
  })
  codigo!: string;
}

export class TutorDeEstudiante {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Ana' })
  nombre!: string;
}

export class EstudianteDeLaLista {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Ana', description: 'El nombre o el seudónimo.' })
  nombre!: string;

  @ApiProperty({ enum: ['ACTIVA', 'REGISTRO_PREVIO'] })
  estado!: 'ACTIVA' | 'REGISTRO_PREVIO';

  @ApiProperty()
  esMenorDeEdad!: boolean;

  @ApiPropertyOptional({
    description: 'Solo en un registro previo: si ya tiene la autorización vigente del acudiente.',
  })
  tieneAutorizacion?: boolean;

  @ApiPropertyOptional({ description: 'Solo la recibe un administrador.' })
  esCuentaDePrueba?: boolean;

  @ApiPropertyOptional({
    type: [TutorDeEstudiante],
    description: 'Los que tienen un vínculo activo. Solo los recibe un administrador.',
  })
  tutores?: TutorDeEstudiante[];
}

@ApiTags('estudiantes')
@Controller('estudiantes')
export class EstudiantesController {
  constructor(private readonly grupos: GruposService) {}

  @Post()
  @Roles('TUTOR', 'ADMINISTRADOR')
  @ApiOperation({
    summary: 'Crea la cuenta de un estudiante de 18 años o más',
    description:
      'La cuenta queda activa y con las preferencias iniciales. Si la crea un tutor, el estudiante queda ' +
      'vinculado con él. Si la crea un administrador, queda sin tutor. El código de acceso está solo en ' +
      'esta respuesta. Si se repite la petición, se crea otra cuenta.',
  })
  @ApiCreatedResponse({ type: EstudianteCreado, description: 'La cuenta quedó creada.' })
  @ApiBadRequestResponse({
    description:
      'Falta un dato, no tiene el formato esperado, la persona es menor de 18 años o la autorización no es ' +
      'la vigente (Problem Details).',
  })
  @ApiForbiddenResponse({
    description:
      'La sesión no es de un tutor ni de un administrador, o la petición viene de un sitio no autorizado ' +
      '(Problem Details).',
  })
  @ApiServiceUnavailableResponse({
    description: 'Falta el texto definitivo de la autorización (Problem Details).',
  })
  crear(
    @Body({ schema: esquemaEstudiante }) datos: DatosDeEstudiante,
    @SesionActual() sesion: SesionVigente,
  ): Promise<EstudianteCreado> {
    return this.grupos.crearEstudiante(datos, sesion);
  }

  @Get()
  @Roles('TUTOR', 'ADMINISTRADOR')
  @ApiOperation({
    summary: 'Lista los estudiantes, por nombre',
    description:
      'Un tutor recibe los que tienen un vínculo activo con él. Un administrador los recibe todos, con sus ' +
      'tutores. No trae el código, el correo ni la edad.',
  })
  @ApiOkResponse({ type: [EstudianteDeLaLista], description: 'Puede estar vacía.' })
  @ApiForbiddenResponse({
    description: 'La sesión no es de un tutor ni de un administrador (Problem Details).',
  })
  listar(@SesionActual() sesion: SesionVigente): Promise<EstudianteDeLaLista[]> {
    return this.grupos.estudiantes(sesion);
  }
}
