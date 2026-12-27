import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { Roles, SesionActual, type SesionVigente } from '../comun/acceso.js';
import {
  campoGrupoId,
  esquemaGrupo,
  GruposDeTutorService,
  type DatosDeGrupo,
} from './grupos-de-tutor.service.js';

const SOLO_TUTOR =
  'La sesión no es de un tutor, o la petición viene de un sitio no autorizado (Problem Details).';
const REPETIDO =
  'El tutor ya tiene un grupo con ese nombre. No distingue las mayúsculas ni los espacios de más; las ' +
  'tildes, sí (Problem Details).';

export class GrupoDeTutor {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Grupo de la mañana' })
  nombre!: string;
}

/** Quien es tutor y administrador usa aquí solo los grupos propios. */
@ApiTags('grupos')
@Controller('grupos')
export class GruposController {
  constructor(private readonly grupos: GruposDeTutorService) {}

  @Post()
  @Roles('TUTOR')
  @ApiOperation({
    summary: 'Crea un grupo del tutor',
    description: 'Queda vacío y con la metodología predeterminada.',
  })
  @ApiCreatedResponse({ type: GrupoDeTutor, description: 'El grupo quedó creado.' })
  @ApiBadRequestResponse({
    description:
      'Falta el nombre, no tiene el formato esperado o se envió otro dato (Problem Details).',
  })
  @ApiForbiddenResponse({ description: SOLO_TUTOR })
  @ApiConflictResponse({ description: REPETIDO })
  crear(
    @Body({ schema: esquemaGrupo }) datos: DatosDeGrupo,
    @SesionActual() { usuario }: SesionVigente,
  ): Promise<GrupoDeTutor> {
    return this.grupos.crear(datos, usuario.id);
  }

  @Get()
  @Roles('TUTOR')
  @ApiOperation({ summary: 'Lista los grupos del tutor, por nombre' })
  @ApiOkResponse({ type: [GrupoDeTutor], description: 'Puede estar vacía.' })
  @ApiForbiddenResponse({ description: 'La sesión no es de un tutor (Problem Details).' })
  listar(@SesionActual() { usuario }: SesionVigente): Promise<GrupoDeTutor[]> {
    return this.grupos.lista(usuario.id);
  }

  @Patch(':id')
  @HttpCode(204)
  @Roles('TUTOR')
  @ApiOperation({
    summary: 'Cambia el nombre de un grupo del tutor',
    description: 'No cambia sus estudiantes ni su metodología.',
  })
  @ApiNoContentResponse({ description: 'El nombre cambió.' })
  @ApiBadRequestResponse({
    description:
      'Falta el nombre, no tiene el formato esperado, se envió otro dato o el identificador no es válido ' +
      '(Problem Details).',
  })
  @ApiForbiddenResponse({ description: SOLO_TUTOR })
  @ApiNotFoundResponse({
    description:
      'No hay un grupo con ese identificador. La respuesta es la misma si es de otro tutor (Problem Details).',
  })
  @ApiConflictResponse({ description: REPETIDO })
  renombrar(
    @Param('id', { schema: campoGrupoId }) id: string,
    @Body({ schema: esquemaGrupo }) datos: DatosDeGrupo,
    @SesionActual() { usuario }: SesionVigente,
  ): Promise<void> {
    return this.grupos.renombrar(id, datos, usuario.id);
  }
}
