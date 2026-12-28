import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Roles, SesionActual, type SesionVigente } from '../comun/acceso.js';
import type {
  AutorizacionDelAcudiente,
  DatosDeActivacion,
  DatosDeCuentaDePrueba,
} from '../identidad/identidad.service.js';
import {
  campoEstudianteId,
  campoId,
  esquemaActivacion,
  esquemaAutorizacionDelAcudiente,
  esquemaCuentaDePrueba,
  esquemaEstudiante,
  esquemaRegistroPrevio,
  esquemaTutorPorAsignar,
  GruposService,
  type EstudiantePorCrear,
  type RegistroPrevio,
  type TutorPorAsignar,
} from './grupos.service.js';

const NO_ENCONTRADO =
  'No hay un estudiante con ese identificador. Un tutor recibe la misma respuesta si no es suyo ' +
  '(Problem Details).';
const SIN_PERMISO =
  'La sesión no es de un tutor ni de un administrador, o la petición viene de un sitio no autorizado ' +
  '(Problem Details).';
const SOLO_ADMINISTRADOR =
  'La sesión no es de un administrador, o la petición viene de un sitio no autorizado (Problem Details).';

export class CodigoDeEstudiante {
  @ApiProperty({
    pattern: '^[0-9]{6}$',
    description:
      'Código de acceso, como texto. Se muestra solo aquí: no se puede volver a consultar.',
  })
  codigo!: string;
}

export class CuentaDePruebaCreada {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Ana' })
  nombre!: string;
}

export class RegistroPrevioCreado {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({
    example: 'Colibrí 4827',
    description:
      'Lo genera el sistema, sin ningún dato del menor. Identifica el registro hasta que se active la cuenta.',
  })
  seudonimo!: string;
}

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

export class GrupoDeEstudiante {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Grupo de la mañana' })
  nombre!: string;

  @ApiPropertyOptional({ description: 'Solo lo recibe un administrador.' })
  tutor?: TutorDeEstudiante;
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
    description:
      'Si tiene un vínculo activo con quien pide la lista. Si es falso, lo ve porque está en un grupo suyo. ' +
      'Solo lo recibe un tutor.',
  })
  tieneVinculo?: boolean;

  @ApiPropertyOptional({
    type: [TutorDeEstudiante],
    description: 'Los que tienen un vínculo activo. Solo los recibe un administrador.',
  })
  tutores?: TutorDeEstudiante[];

  @ApiProperty({
    type: [GrupoDeEstudiante],
    description:
      'Los grupos en que está, por nombre. Un tutor recibe solo los suyos. Puede estar vacía.',
  })
  grupos!: GrupoDeEstudiante[];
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
      'vinculado con él. Si la crea un administrador, puede elegir el tutor o dejarla sin ninguno. El código ' +
      'de acceso está solo en esta respuesta. Si se repite la petición, se crea otra cuenta.',
  })
  @ApiCreatedResponse({ type: EstudianteCreado, description: 'La cuenta quedó creada.' })
  @ApiBadRequestResponse({
    description:
      'Falta un dato, no tiene el formato esperado, la persona es menor de 18 años o la autorización no es ' +
      'la vigente (Problem Details).',
  })
  @ApiForbiddenResponse({
    description:
      'La sesión no es de un tutor ni de un administrador, un tutor eligió el tutor, o la petición viene de ' +
      'un sitio no autorizado (Problem Details).',
  })
  @ApiConflictResponse({
    description: 'La persona elegida no es un tutor con la cuenta activa (Problem Details).',
  })
  @ApiServiceUnavailableResponse({
    description: 'Falta el texto definitivo de la autorización (Problem Details).',
  })
  crear(
    @Body({ schema: esquemaEstudiante }) datos: EstudiantePorCrear,
    @SesionActual() sesion: SesionVigente,
  ): Promise<EstudianteCreado> {
    return this.grupos.crearEstudiante(datos, sesion);
  }

  @Get()
  @Roles('TUTOR', 'ADMINISTRADOR')
  @ApiOperation({
    summary: 'Lista los estudiantes, por nombre',
    description:
      'Un tutor recibe los que tienen un vínculo activo con él o están en un grupo suyo. Un administrador los ' +
      'recibe todos, con sus tutores y sus grupos. No trae el código, el correo ni la edad.',
  })
  @ApiOkResponse({ type: [EstudianteDeLaLista], description: 'Puede estar vacía.' })
  @ApiForbiddenResponse({
    description: 'La sesión no es de un tutor ni de un administrador (Problem Details).',
  })
  listar(@SesionActual() sesion: SesionVigente): Promise<EstudianteDeLaLista[]> {
    return this.grupos.estudiantes(sesion);
  }

  @Post('cuentas-de-prueba')
  @Roles('ADMINISTRADOR')
  @ApiOperation({
    summary: 'Crea una cuenta de prueba',
    description:
      'Es ficticia: sirve para que el administrador ensaye la sesión guiada. Queda activa y no lleva edad, ' +
      'autorización, código ni tutor.',
  })
  @ApiCreatedResponse({ type: CuentaDePruebaCreada, description: 'La cuenta quedó creada.' })
  @ApiBadRequestResponse({
    description: 'Falta el nombre o no tiene el formato esperado (Problem Details).',
  })
  @ApiForbiddenResponse({ description: SOLO_ADMINISTRADOR })
  crearDePrueba(
    @Body({ schema: esquemaCuentaDePrueba }) datos: DatosDeCuentaDePrueba,
    @SesionActual() sesion: SesionVigente,
  ): Promise<CuentaDePruebaCreada> {
    return this.grupos.crearCuentaDePrueba(datos, sesion);
  }

  @Post('registros-previos')
  @Roles('TUTOR', 'ADMINISTRADOR')
  @ApiOperation({
    summary: 'Hace el registro previo de un estudiante menor de 18 años',
    description:
      'No recibe datos del menor. La respuesta trae un seudónimo generado, que se anota en el formato que ' +
      'firma el acudiente. Si lo hace un tutor, el estudiante queda vinculado con él. Un administrador puede ' +
      'elegir el tutor o dejarlo sin ninguno. Si se repite la petición, se crea otro registro.',
  })
  @ApiBody({ required: false })
  @ApiCreatedResponse({
    type: RegistroPrevioCreado,
    description: 'El registro previo quedó hecho.',
  })
  @ApiBadRequestResponse({
    description:
      'Se envió un dato del menor u otro que no se espera, o el tutor no es un identificador válido ' +
      '(Problem Details).',
  })
  @ApiForbiddenResponse({
    description:
      'La sesión no es de un tutor ni de un administrador, un tutor eligió el tutor, o la petición viene de ' +
      'un sitio no autorizado (Problem Details).',
  })
  @ApiConflictResponse({
    description: 'La persona elegida no es un tutor con la cuenta activa (Problem Details).',
  })
  registrarMenor(
    @Body({ schema: esquemaRegistroPrevio }) datos: RegistroPrevio,
    @SesionActual() sesion: SesionVigente,
  ): Promise<RegistroPrevioCreado> {
    return this.grupos.registrarMenor(datos, sesion);
  }

  @Post(':id/autorizacion-acudiente')
  @HttpCode(204)
  @Roles('ADMINISTRADOR')
  @ApiOperation({
    summary: 'Registra la autorización que firmó el acudiente de un menor',
    description:
      'La cuenta sigue en registro previo hasta que se active. No recibe el nombre, el documento, el contacto ' +
      'ni ningún otro dato del acudiente.',
  })
  @ApiNoContentResponse({ description: 'La autorización quedó registrada.' })
  @ApiBadRequestResponse({
    description:
      'Falta confirmar la firma, la versión no es la vigente, la fecha o el identificador no son válidos, o se ' +
      'envió un dato que no se espera (Problem Details).',
  })
  @ApiForbiddenResponse({ description: SOLO_ADMINISTRADOR })
  @ApiNotFoundResponse({
    description: 'No hay un estudiante con ese identificador (Problem Details).',
  })
  @ApiConflictResponse({
    description:
      'Ya hay una autorización registrada, o la cuenta no es un registro previo (Problem Details).',
  })
  @ApiServiceUnavailableResponse({
    description: 'Falta el texto definitivo de la autorización del acudiente (Problem Details).',
  })
  registrarAutorizacion(
    @Param('id', { schema: campoEstudianteId }) id: string,
    @Body({ schema: esquemaAutorizacionDelAcudiente }) datos: AutorizacionDelAcudiente,
    @SesionActual() sesion: SesionVigente,
  ): Promise<void> {
    return this.grupos.registrarAutorizacion(id, datos, sesion);
  }

  @Post(':id/activacion')
  @HttpCode(200)
  @Roles('TUTOR', 'ADMINISTRADOR')
  @ApiOperation({
    summary: 'Activa la cuenta de un menor con su nombre y su edad',
    description:
      'Lo hace un tutor del estudiante o un administrador, después de registrar la autorización del ' +
      'acudiente. El nombre reemplaza al seudónimo. El código de acceso está solo en esta respuesta.',
  })
  @ApiOkResponse({ type: EstudianteCreado, description: 'La cuenta quedó activa.' })
  @ApiBadRequestResponse({
    description:
      'Falta un dato, no tiene el formato esperado, la persona tiene 18 años o más, o el identificador no es ' +
      'válido (Problem Details).',
  })
  @ApiForbiddenResponse({ description: SIN_PERMISO })
  @ApiNotFoundResponse({ description: NO_ENCONTRADO })
  @ApiConflictResponse({
    description:
      'Falta la autorización vigente del acudiente, o la cuenta no es un registro previo (Problem Details).',
  })
  activar(
    @Param('id', { schema: campoEstudianteId }) id: string,
    @Body({ schema: esquemaActivacion }) datos: DatosDeActivacion,
    @SesionActual() sesion: SesionVigente,
  ): Promise<EstudianteCreado> {
    return this.grupos.activar(id, datos, sesion);
  }

  @Post(':id/codigo')
  @HttpCode(200)
  @Roles('TUTOR', 'ADMINISTRADOR')
  @ApiOperation({
    summary: 'Genera un código de acceso nuevo para un estudiante',
    description:
      'Lo pide un tutor del estudiante o un administrador. El código anterior deja de servir y se cierran ' +
      'las sesiones que abrió. El nuevo está solo en esta respuesta.',
  })
  @ApiOkResponse({ type: CodigoDeEstudiante, description: 'El código cambió.' })
  @ApiBadRequestResponse({ description: 'El identificador no es válido (Problem Details).' })
  @ApiForbiddenResponse({ description: SIN_PERMISO })
  @ApiNotFoundResponse({ description: NO_ENCONTRADO })
  @ApiConflictResponse({
    description: 'Es un registro previo o una cuenta de prueba (Problem Details).',
  })
  regenerarCodigo(
    @Param('id', { schema: campoEstudianteId }) id: string,
    @SesionActual() sesion: SesionVigente,
  ): Promise<CodigoDeEstudiante> {
    return this.grupos.regenerarCodigo(id, sesion);
  }

  @Post(':id/tutores')
  @HttpCode(204)
  @Roles('ADMINISTRADOR')
  @ApiOperation({
    summary: 'Asigna un tutor a un estudiante',
    description:
      'Los tutores que ya tenía siguen. Si ya estaba asignado, no cambia nada. Los tutores que se pueden ' +
      'elegir están en `GET /v1/tutores`.',
  })
  @ApiNoContentResponse({ description: 'El tutor quedó asignado.' })
  @ApiBadRequestResponse({
    description: 'Falta el tutor o un identificador no es válido (Problem Details).',
  })
  @ApiForbiddenResponse({ description: SOLO_ADMINISTRADOR })
  @ApiNotFoundResponse({
    description: 'No hay un estudiante con ese identificador (Problem Details).',
  })
  @ApiConflictResponse({
    description:
      'La persona elegida no es un tutor con la cuenta activa, es el mismo estudiante, o se trata de una ' +
      'cuenta de prueba (Problem Details).',
  })
  asignarTutor(
    @Param('id', { schema: campoEstudianteId }) id: string,
    @Body({ schema: esquemaTutorPorAsignar }) { tutorId }: TutorPorAsignar,
    @SesionActual() sesion: SesionVigente,
  ): Promise<void> {
    return this.grupos.asignarTutor(id, tutorId, sesion);
  }

  @Delete(':id/tutores/:tutorId')
  @HttpCode(204)
  @Roles('TUTOR', 'ADMINISTRADOR')
  @ApiOperation({
    summary: 'Termina el vínculo entre un estudiante y un tutor',
    description:
      'Lo hace ese mismo tutor o un administrador. Siguen la cuenta del estudiante, su historial y sus otros ' +
      'tutores. Si lo hace el tutor, el estudiante sigue en los grupos y en la lista de ese tutor si está en ' +
      'uno. Si no está en ninguno, sale de la lista, y repetirlo responde `404`. Si lo hace un administrador, ' +
      'el estudiante sale además de todos los grupos de ese tutor, aunque no haya un vínculo; repetirlo ' +
      'responde `204`. Quien es tutor y administrador actúa como administrador.',
  })
  @ApiNoContentResponse({ description: 'El vínculo no está activo.' })
  @ApiBadRequestResponse({ description: 'Un identificador no es válido (Problem Details).' })
  @ApiForbiddenResponse({
    description:
      'La sesión no es de un tutor ni de un administrador, el vínculo es de otro tutor, o la petición viene ' +
      'de un sitio no autorizado (Problem Details).',
  })
  @ApiNotFoundResponse({ description: NO_ENCONTRADO })
  terminarVinculo(
    @Param('id', { schema: campoEstudianteId }) id: string,
    @Param('tutorId', { schema: campoId }) tutorId: string,
    @SesionActual() sesion: SesionVigente,
  ): Promise<void> {
    return this.grupos.terminarVinculo(id, tutorId, sesion);
  }
}
