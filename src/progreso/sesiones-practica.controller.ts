import {
  Body,
  Controller,
  Get,
  HttpCode,
  Injectable,
  Param,
  Post,
  UseInterceptors,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { HttpAdapterHost, type AbstractHttpAdapter } from '@nestjs/core';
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
import { map } from 'rxjs';
import { Roles, SesionActual, type SesionVigente } from '../comun/acceso.js';
import { MOTIVOS_DE_CONFLICTO } from '../comun/conflicto.js';
import {
  campoPracticaId,
  esquemaApertura,
  SesionesPracticaService,
  type DatosDeApertura,
} from './sesiones-practica.service.js';

const SOLO_TUTOR =
  'La sesión no es de un tutor, o la petición viene de un sitio no autorizado (Problem Details).';
const ID_INVALIDO = 'El identificador no es válido (Problem Details).';
const SIN_PRACTICA =
  'No hay una práctica con ese identificador. La respuesta es la misma si la abrió otra persona o si el ' +
  'estudiante ya no es del tutor (Problem Details).';

export class ParteDeLaPractica {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Ana' })
  nombre!: string;
}

export class PreferenciasDeLaPractica {
  @ApiProperty({
    enum: ['LECTOR_PANTALLA', 'VOZ_SITIO'],
    description: 'El del perfil o, si no tiene, el que usaba el tutor al abrir.',
  })
  modoNarracion!: 'LECTOR_PANTALLA' | 'VOZ_SITIO';

  @ApiProperty({ enum: ['FORMACION', 'SIMULTANEO'] })
  modoEscritura!: 'FORMACION' | 'SIMULTANEO';

  @ApiProperty({ enum: ['PIZARRA', 'DIRECTA'] })
  orientacionBotones!: 'PIZARRA' | 'DIRECTA';

  @ApiProperty({ type: 'integer', minimum: 1, maximum: 30, example: 3 })
  tiempoCierreS!: number;

  @ApiProperty({ description: 'Si se dice el número de cada punto al pulsarlo.' })
  anunciarPunto!: boolean;
}

export class PracticaAbierta {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: '4827-1536', description: 'Para anotarlo junto al video.' })
  codigo!: string;

  @ApiProperty({ enum: ['ORDINARIA', 'INVESTIGACION', 'PRUEBA'] })
  finalidad!: 'ORDINARIA' | 'INVESTIGACION' | 'PRUEBA';

  @ApiProperty({ description: 'Con su nombre o su seudónimo.' })
  estudiante!: ParteDeLaPractica;

  @ApiProperty({ required: false, description: 'El que rige. Falta si no rige ninguno.' })
  grupo?: ParteDeLaPractica;

  @ApiProperty({ description: 'La que rige.' })
  metodologia!: ParteDeLaPractica;

  @ApiProperty()
  preferencias!: PreferenciasDeLaPractica;

  @ApiProperty({ type: 'integer', example: 0, description: 'Las del dispositivo, en total.' })
  desconexiones!: number;

  @ApiProperty({ description: 'Hora del servidor.' })
  inicio!: Date;

  @ApiProperty({
    type: 'integer',
    description:
      'Milisegundos desde el inicio hasta ahora o, si ya terminó, hasta el fin. Para no depender del reloj ' +
      'del computador.',
  })
  transcurridoMs!: number;

  @ApiProperty({
    description: 'La cerraron, la abrieron en otro lugar o pasó una hora sin actividad.',
  })
  terminada!: boolean;
}

/** Responde `201` si la sesión es nueva y `200` si la petición era una repetición. */
@Injectable()
export class EstadoDeApertura implements NestInterceptor {
  constructor(private readonly host: HttpAdapterHost<AbstractHttpAdapter>) {}

  intercept(
    contexto: ExecutionContext,
    siguiente: CallHandler<{ esNueva: boolean; practica: PracticaAbierta }>,
  ) {
    const respuesta = contexto.switchToHttp().getResponse<object>();
    return siguiente.handle().pipe(
      map(({ esNueva, practica }) => {
        if (!esNueva) this.host.httpAdapter.status(respuesta, 200);
        return practica;
      }),
    );
  }
}

/** Sesiones guiadas. Quien es tutor y administrador abre aquí solo las de sus propios estudiantes. */
@ApiTags('sesiones-practica')
@Controller('sesiones-practica')
export class SesionesPracticaController {
  constructor(private readonly practicas: SesionesPracticaService) {}

  @Post()
  @Roles('TUTOR')
  @UseInterceptors(EstadoDeApertura)
  @ApiOperation({
    summary: 'Abre la práctica de un estudiante del tutor',
    description:
      'Queda a nombre del estudiante, sin sus credenciales. Si está en un solo grupo del tutor, rige ese. Solo ' +
      'hay una práctica abierta por estudiante: si ya hay una de la misma persona, si lleva una hora sin ' +
      'actividad o si quien la abrió ya no lo tiene, se cierra sin preguntar.',
  })
  @ApiCreatedResponse({ type: PracticaAbierta, description: 'La práctica quedó abierta.' })
  @ApiOkResponse({
    type: PracticaAbierta,
    description: 'La petición es una repetición: es la misma práctica, que sigue abierta.',
  })
  @ApiBadRequestResponse({
    description: 'Falta un dato, no tiene el formato esperado o se envió otro (Problem Details).',
  })
  @ApiForbiddenResponse({ description: SOLO_TUTOR })
  @ApiNotFoundResponse({
    description:
      'No hay un estudiante o un grupo con ese identificador. La respuesta es la misma si es de otro tutor ' +
      '(Problem Details).',
  })
  @ApiConflictResponse({
    description:
      'No se abrió. Con `motivo`, el sitio pregunta y repite la petición: `ELEGIR_GRUPO`, si el estudiante ' +
      'está en varios grupos del tutor y falta `grupoId`; `PRACTICA_ABIERTA`, si otra persona la tiene abierta ' +
      'y falta confirmar con `cerrarAbierta`. Sin `motivo`: es un registro previo, no está en el grupo elegido ' +
      'o el identificador ya se usó. Quien también es administrador recibe además la explicación si no es su ' +
      'estudiante, si es una cuenta de prueba o si es su propia cuenta (Problem Details).',
    content: {
      'application/problem+json': {
        schema: {
          type: 'object',
          required: ['type', 'title', 'status', 'detail'],
          properties: {
            type: { type: 'string', example: 'about:blank' },
            title: { type: 'string', example: 'Conflicto' },
            status: { type: 'integer', example: 409 },
            detail: { type: 'string', description: 'Para leerlo a la persona.' },
            instance: { type: 'string' },
            motivo: {
              type: 'string',
              enum: [...MOTIVOS_DE_CONFLICTO],
              description: 'Solo si la persona puede resolverlo con otra respuesta.',
            },
          },
        },
      },
    },
  })
  abrir(
    @Body({ schema: esquemaApertura }) datos: DatosDeApertura,
    @SesionActual() sesion: SesionVigente,
  ) {
    return this.practicas.abrir(datos, sesion);
  }

  @Get(':id')
  @Roles('TUTOR')
  @ApiOperation({
    summary: 'Muestra una práctica que abrió el tutor',
    description:
      'Para seguir después de recargar la página. No cambia nada, aunque ya haya terminado.',
  })
  @ApiOkResponse({ type: PracticaAbierta, description: 'La práctica.' })
  @ApiBadRequestResponse({ description: ID_INVALIDO })
  @ApiForbiddenResponse({ description: 'La sesión no es de un tutor (Problem Details).' })
  @ApiNotFoundResponse({ description: SIN_PRACTICA })
  ver(
    @Param('id', { schema: campoPracticaId }) id: string,
    @SesionActual() { usuario }: SesionVigente,
  ): Promise<PracticaAbierta> {
    return this.practicas.ver(id, usuario.id);
  }

  @Post(':id/actividad')
  @HttpCode(204)
  @Roles('TUTOR')
  @ApiOperation({
    summary: 'Informa que la práctica sigue en uso',
    description:
      'El sitio lo envía cada 5 minutos, solo si hubo uso del dispositivo, del teclado o de la pantalla. ' +
      'También extiende la sesión de acceso. Tras una hora sin ninguno, la práctica termina.',
  })
  @ApiNoContentResponse({ description: 'La actividad quedó anotada.' })
  @ApiBadRequestResponse({ description: ID_INVALIDO })
  @ApiForbiddenResponse({ description: SOLO_TUTOR })
  @ApiNotFoundResponse({ description: SIN_PRACTICA })
  @ApiConflictResponse({
    description:
      'La práctica ya terminó: la cerraron, la abrieron en otro lugar o pasó una hora sin actividad. No se ' +
      'reabre (Problem Details).',
  })
  registrarActividad(
    @Param('id', { schema: campoPracticaId }) id: string,
    @SesionActual() { usuario }: SesionVigente,
  ): Promise<void> {
    return this.practicas.registrarActividad(id, usuario.id);
  }

  @Post(':id/cierre')
  @HttpCode(204)
  @Roles('TUTOR')
  @ApiOperation({
    summary: 'Cierra una práctica que abrió el tutor',
    description:
      'También si el estudiante ya no es suyo. Repetirlo no cambia nada. Si ya había pasado una hora sin ' +
      'actividad, el fin es la última. Cuenta como actividad de la sesión de acceso: un reintento automático ' +
      'del sitio debe tener un límite.',
  })
  @ApiNoContentResponse({ description: 'La práctica está cerrada.' })
  @ApiBadRequestResponse({ description: ID_INVALIDO })
  @ApiForbiddenResponse({ description: SOLO_TUTOR })
  @ApiNotFoundResponse({
    description:
      'No hay una práctica con ese identificador, o la abrió otra persona (Problem Details).',
  })
  cerrar(
    @Param('id', { schema: campoPracticaId }) id: string,
    @SesionActual() { usuario }: SesionVigente,
  ): Promise<void> {
    return this.practicas.cerrar(id, usuario.id);
  }
}
