import { Module } from '@nestjs/common';
import { ContenidosModule } from '../contenidos/contenidos.module.js';
import { GruposModule } from '../grupos/grupos.module.js';
import { IdentidadModule } from '../identidad/identidad.module.js';
import { CodigosDeSesion } from './codigos-de-sesion.js';
import { IntentosController } from './intentos.controller.js';
import { IntentosService } from './intentos.service.js';
import { PresentacionesController } from './presentaciones.controller.js';
import { PresentacionesService } from './presentaciones.service.js';
import { SesionesPracticaController } from './sesiones-practica.controller.js';
import { SesionesPracticaService } from './sesiones-practica.service.js';

/** Sesiones de práctica (RF-45, RF-39a), sus intentos (RF-23) y el avance del estudiante (RF-48). */
@Module({
  imports: [IdentidadModule, ContenidosModule, GruposModule],
  controllers: [SesionesPracticaController, IntentosController, PresentacionesController],
  providers: [SesionesPracticaService, IntentosService, PresentacionesService, CodigosDeSesion],
})
export class ProgresoModule {}
