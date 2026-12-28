import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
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
  esquemaEstudiantePorAgregar,
  esquemaGrupo,
  GruposDeTutorService,
  type DatosDeGrupo,
  type EstudiantePorAgregar,
} from './grupos-de-tutor.service.js';
import { campoEstudianteId } from './grupos.service.js';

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

export class EstudianteDelGrupo {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Ana', description: 'El nombre o el seudónimo.' })
  nombre!: string;
}

export class GrupoConEstudiantes extends GrupoDeTutor {
  @ApiProperty({ type: [EstudianteDelGrupo], description: 'Por nombre. Puede estar vacía.' })
  estudiantes!: EstudianteDelGrupo[];
}

const SIN_GRUPO =
  'No hay un grupo con ese identificador. La respuesta es la misma si es de otro tutor (Problem Details).';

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
  @ApiNotFoundResponse({ description: SIN_GRUPO })
  @ApiConflictResponse({ description: REPETIDO })
  renombrar(
    @Param('id', { schema: campoGrupoId }) id: string,
    @Body({ schema: esquemaGrupo }) datos: DatosDeGrupo,
    @SesionActual() { usuario }: SesionVigente,
  ): Promise<void> {
    return this.grupos.renombrar(id, datos, usuario.id);
  }

  @Get(':id')
  @Roles('TUTOR')
  @ApiOperation({ summary: 'Muestra un grupo del tutor, con sus estudiantes' })
  @ApiOkResponse({ type: GrupoConEstudiantes, description: 'El grupo.' })
  @ApiBadRequestResponse({ description: 'El identificador no es válido (Problem Details).' })
  @ApiForbiddenResponse({ description: 'La sesión no es de un tutor (Problem Details).' })
  @ApiNotFoundResponse({ description: SIN_GRUPO })
  ver(
    @Param('id', { schema: campoGrupoId }) id: string,
    @SesionActual() { usuario }: SesionVigente,
  ): Promise<GrupoConEstudiantes> {
    return this.grupos.ver(id, usuario.id);
  }

  @Post(':id/estudiantes')
  @HttpCode(204)
  @Roles('TUTOR')
  @ApiOperation({
    summary: 'Agrega a un estudiante del tutor a uno de sus grupos',
    description:
      'Debe ser un estudiante del tutor, por su vínculo o por otro grupo suyo, y tener la cuenta activa. Puede ' +
      'estar en varios grupos. Si ya está en este, no cambia nada. Si había salido, vuelve a entrar.',
  })
  @ApiNoContentResponse({ description: 'El estudiante está en el grupo.' })
  @ApiBadRequestResponse({
    description:
      'Falta el estudiante, se envió otro dato o un identificador no es válido (Problem Details).',
  })
  @ApiForbiddenResponse({ description: SOLO_TUTOR })
  @ApiNotFoundResponse({
    description:
      'No hay un grupo o un estudiante con ese identificador. La respuesta es la misma si es de otro tutor ' +
      '(Problem Details).',
  })
  @ApiConflictResponse({
    description:
      'Es un registro previo. Quien también es administrador recibe además esta respuesta con el motivo si no ' +
      'es su estudiante, si es una cuenta de prueba o si es su propia cuenta (Problem Details).',
  })
  agregar(
    @Param('id', { schema: campoGrupoId }) id: string,
    @Body({ schema: esquemaEstudiantePorAgregar }) { estudianteId }: EstudiantePorAgregar,
    @SesionActual() sesion: SesionVigente,
  ): Promise<void> {
    return this.grupos.agregar(id, estudianteId, sesion);
  }

  @Delete(':id/estudiantes/:estudianteId')
  @HttpCode(204)
  @Roles('TUTOR')
  @ApiOperation({
    summary: 'Quita a un estudiante de un grupo del tutor',
    description:
      'Sale solo de ese grupo. Si era su grupo principal, queda sin ninguno. Siguen su cuenta, su historial, ' +
      'sus otros grupos y el vínculo con el tutor. Sin ese vínculo ni otro grupo del tutor, el tutor deja de ' +
      'verlo, y solo un administrador puede asignárselo otra vez. Quitarlo de nuevo no cambia nada.',
  })
  @ApiNoContentResponse({ description: 'El estudiante no está en el grupo.' })
  @ApiBadRequestResponse({ description: 'Un identificador no es válido (Problem Details).' })
  @ApiForbiddenResponse({ description: SOLO_TUTOR })
  @ApiNotFoundResponse({
    description:
      'No hay un grupo con ese identificador, es de otro tutor, o el estudiante nunca estuvo en él (Problem ' +
      'Details).',
  })
  quitar(
    @Param('id', { schema: campoGrupoId }) id: string,
    @Param('estudianteId', { schema: campoEstudianteId }) estudianteId: string,
    @SesionActual() { usuario }: SesionVigente,
  ): Promise<void> {
    return this.grupos.quitar(id, estudianteId, usuario.id);
  }
}
