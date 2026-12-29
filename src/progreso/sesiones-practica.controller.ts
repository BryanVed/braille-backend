import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseInterceptors,
} from '@nestjs/common';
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
import { Roles, SesionActual, SinActividad, type SesionVigente } from '../comun/acceso.js';
import { EstadoDeCreacion } from './estado-de-creacion.js';
import {
  campoPracticaId,
  esquemaAjustes,
  esquemaApertura,
  esquemaDesconexiones,
  SesionesPracticaService,
  type AjustesDeLaPractica,
  type DatosDeApertura,
  type TotalDeDesconexiones,
} from './sesiones-practica.service.js';

export const SIN_ROL =
  'La sesión no es de un tutor ni de un administrador, o la petición viene de un sitio no autorizado ' +
  '(Problem Details).';
const ID_INVALIDO = 'El identificador no es válido (Problem Details).';
export const SIN_PRACTICA =
  'No hay una práctica con ese identificador. La respuesta es la misma si la abrió otra persona, si el ' +
  'estudiante ya no es del tutor o si quien abrió una prueba ya no es administrador (Problem Details).';
const TERMINADA =
  'La práctica ya terminó: la cerraron, la abrieron en otro lugar o pasó una hora sin actividad. No se ' +
  'reabre (Problem Details).';

export class ParteDeLaPractica {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Ana' })
  nombre!: string;
}

export class PreferenciasDeLaPractica {
  @ApiProperty({
    enum: ['LECTOR_PANTALLA', 'VOZ_SITIO'],
    description:
      'El del perfil o, si no tiene, el que usaba el sitio al abrir. Puede cambiar durante la sesión.',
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

export class SignoDelAvance {
  @ApiProperty({ example: 'd', description: 'Como está en el catálogo: `d` o `punto-3`.' })
  signo!: string;

  @ApiProperty({ description: 'Ya se presentó. La lectura sigue en el primero sin presentar.' })
  presentado!: boolean;

  @ApiProperty({
    description:
      'Tiene un acierto al escribirlo o, si es un punto, al marcarlo dictado. La escritura sigue en el primero ' +
      'sin acierto.',
  })
  acertado!: boolean;
}

export class ModuloDelAvance {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'M1' })
  codigo!: string;

  @ApiProperty({ example: 'Serie 1' })
  nombre!: string;

  @ApiProperty({ description: 'Ya se presentaron todos sus signos.' })
  lecturaCompleta!: boolean;

  @ApiProperty({
    description:
      'Con la lectura completa y un acierto en cada signo. El módulo 0, solo con los seis puntos dictados. El ' +
      'repaso no lo cambia.',
  })
  aprobado!: boolean;

  @ApiProperty({ type: [SignoDelAvance], description: 'En el orden en que se enseñan.' })
  signos!: SignoDelAvance[];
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

  @ApiProperty({
    type: [ModuloDelAvance],
    description:
      'El avance del estudiante hoy, en los módulos de la metodología, en orden. Reúne todas sus prácticas.',
  })
  avance!: ModuloDelAvance[];
}

/** Sesiones guiadas. La finalidad decide si quien es tutor y administrador actúa como uno o como otro. */
@ApiTags('sesiones-practica')
@Controller('sesiones-practica')
export class SesionesPracticaController {
  constructor(private readonly practicas: SesionesPracticaService) {}

  @Post()
  @Roles('TUTOR', 'ADMINISTRADOR')
  @UseInterceptors(EstadoDeCreacion)
  @ApiOperation({
    summary: 'Abre la práctica de un estudiante del tutor o de una cuenta de prueba',
    description:
      'Queda a nombre del estudiante, sin sus credenciales. La ordinaria la abre un tutor: si el estudiante ' +
      'está en un solo grupo suyo, rige ese. La de prueba la abre un administrador, con una cuenta de prueba. ' +
      'Solo hay una práctica abierta por estudiante: si ya hay una de la misma persona, si lleva una hora sin ' +
      'actividad o si quien la abrió ya no puede seguir en ella, se cierra sin preguntar.',
  })
  @ApiCreatedResponse({ type: PracticaAbierta, description: 'La práctica quedó abierta.' })
  @ApiOkResponse({
    type: PracticaAbierta,
    description: 'La petición es una repetición: es la misma práctica, que sigue abierta.',
  })
  @ApiBadRequestResponse({
    description:
      'Falta un dato, no tiene el formato esperado o se envió otro. También si una prueba lleva grupo o una ' +
      'ordinaria lleva acompañante (Problem Details).',
  })
  @ApiForbiddenResponse({
    description:
      'Un tutor pidió una prueba, un administrador que no es tutor pidió una ordinaria, la sesión no es de ' +
      'ninguno de los dos o la petición viene de un sitio no autorizado (Problem Details).',
  })
  @ApiNotFoundResponse({
    description:
      'No hay un estudiante o un grupo con ese identificador. La respuesta es la misma si es de otro tutor ' +
      '(Problem Details).',
  })
  @ApiConflictResponse({
    description:
      'No se abrió. Con `motivo`, el sitio pregunta y repite la petición: `ELEGIR_GRUPO`, si el estudiante ' +
      'está en varios grupos del tutor y falta `grupoId`; `PRACTICA_ABIERTA`, si otra persona la tiene abierta ' +
      'y falta confirmar con `cerrarAbierta`. Sin `motivo`: es un registro previo, no está en el grupo elegido, ' +
      'el identificador ya se usó, la prueba no es con una cuenta de prueba o esa persona no puede ' +
      'acompañar. Quien también es administrador recibe además la explicación si no es su ' +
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
              enum: ['ELEGIR_GRUPO', 'PRACTICA_ABIERTA'],
              description: 'Solo si la persona puede resolverlo con otra respuesta.',
            },
          },
        },
      },
    },
  })
  async abrir(
    @Body({ schema: esquemaApertura }) datos: DatosDeApertura,
    @SesionActual() sesion: SesionVigente,
  ): Promise<PracticaAbierta & { esNueva: boolean }> {
    const { esNueva, practica } = await this.practicas.abrir(datos, sesion);
    return { esNueva, ...practica };
  }

  @Get(':id')
  @Roles('TUTOR', 'ADMINISTRADOR')
  @ApiOperation({
    summary: 'Muestra una práctica que abrió la misma persona',
    description:
      'Para seguir después de recargar la página. No cambia nada, aunque ya haya terminado.',
  })
  @ApiOkResponse({ type: PracticaAbierta, description: 'La práctica.' })
  @ApiBadRequestResponse({ description: ID_INVALIDO })
  @ApiForbiddenResponse({
    description: 'La sesión no es de un tutor ni de un administrador (Problem Details).',
  })
  @ApiNotFoundResponse({ description: SIN_PRACTICA })
  ver(
    @Param('id', { schema: campoPracticaId }) id: string,
    @SesionActual() { usuario }: SesionVigente,
  ): Promise<PracticaAbierta> {
    return this.practicas.ver(id, usuario.id);
  }

  @Patch(':id')
  @HttpCode(204)
  @Roles('TUTOR', 'ADMINISTRADOR')
  @ApiOperation({
    summary: 'Ajusta una práctica abierta',
    description:
      'El tiempo de cierre queda también en el perfil del estudiante. El modo de narración cambia solo en ' +
      'esta sesión. Lo demás se fija al abrirla.',
  })
  @ApiNoContentResponse({ description: 'La práctica quedó ajustada.' })
  @ApiBadRequestResponse({
    description:
      'No trae ningún ajuste, un valor no es válido o se envió otro dato (Problem Details).',
  })
  @ApiForbiddenResponse({ description: SIN_ROL })
  @ApiNotFoundResponse({ description: SIN_PRACTICA })
  @ApiConflictResponse({ description: TERMINADA })
  ajustar(
    @Param('id', { schema: campoPracticaId }) id: string,
    @Body({ schema: esquemaAjustes }) ajustes: AjustesDeLaPractica,
    @SesionActual() { usuario }: SesionVigente,
  ): Promise<void> {
    return this.practicas.ajustar(id, usuario.id, ajustes);
  }

  @Post(':id/actividad')
  @HttpCode(204)
  @Roles('TUTOR', 'ADMINISTRADOR')
  @ApiOperation({
    summary: 'Informa que la práctica sigue en uso',
    description:
      'El sitio lo envía cada 5 minutos, solo si hubo uso del dispositivo, del teclado o de la pantalla. ' +
      'También extiende la sesión de acceso. Tras una hora sin ninguno, la práctica termina.',
  })
  @ApiNoContentResponse({ description: 'La actividad quedó anotada.' })
  @ApiBadRequestResponse({ description: ID_INVALIDO })
  @ApiForbiddenResponse({ description: SIN_ROL })
  @ApiNotFoundResponse({ description: SIN_PRACTICA })
  @ApiConflictResponse({ description: TERMINADA })
  registrarActividad(
    @Param('id', { schema: campoPracticaId }) id: string,
    @SesionActual() { usuario }: SesionVigente,
  ): Promise<void> {
    return this.practicas.registrarActividad(id, usuario.id);
  }

  @Post(':id/desconexiones')
  @HttpCode(204)
  @Roles('TUTOR', 'ADMINISTRADOR')
  @SinActividad()
  @ApiOperation({
    summary: 'Informa cuántas veces se desconectó el dispositivo',
    description:
      'El sitio envía el total de la sesión, y queda el mayor: repetirlo no suma. Con la misma sesión en dos ' +
      'pestañas, los totales tampoco se suman. También vale si la práctica ya terminó. No extiende la sesión ' +
      'de acceso.',
  })
  @ApiNoContentResponse({ description: 'El total quedó anotado.' })
  @ApiBadRequestResponse({
    description: 'El identificador o el total no son válidos (Problem Details).',
  })
  @ApiForbiddenResponse({ description: SIN_ROL })
  @ApiNotFoundResponse({ description: SIN_PRACTICA })
  registrarDesconexiones(
    @Param('id', { schema: campoPracticaId }) id: string,
    @Body({ schema: esquemaDesconexiones }) { total }: TotalDeDesconexiones,
    @SesionActual() { usuario }: SesionVigente,
  ): Promise<void> {
    return this.practicas.registrarDesconexiones(id, usuario.id, total);
  }

  @Post(':id/cierre')
  @HttpCode(204)
  @Roles('TUTOR', 'ADMINISTRADOR')
  @ApiOperation({
    summary: 'Cierra una práctica que abrió la misma persona',
    description:
      'También si ya no puede seguir en ella. Repetirlo no cambia nada. Si ya había pasado una hora sin ' +
      'actividad, el fin es la última. Cuenta como actividad de la sesión de acceso: un reintento automático ' +
      'del sitio debe tener un límite.',
  })
  @ApiNoContentResponse({ description: 'La práctica está cerrada.' })
  @ApiBadRequestResponse({ description: ID_INVALIDO })
  @ApiForbiddenResponse({ description: SIN_ROL })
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
