import { Module } from '@nestjs/common';
import { ContenidosModule } from '../contenidos/contenidos.module.js';
import { GruposModule } from '../grupos/grupos.module.js';
import { IdentidadModule } from '../identidad/identidad.module.js';
import { CodigosDeSesion } from './codigos-de-sesion.js';
import { IntentosController } from './intentos.controller.js';
import { IntentosService } from './intentos.service.js';
import { SesionesPracticaController } from './sesiones-practica.controller.js';
import { SesionesPracticaService } from './sesiones-practica.service.js';

/** Sesiones de práctica (RF-45, RF-39a) y sus intentos (RF-23). El avance llega después. */
@Module({
  imports: [IdentidadModule, ContenidosModule, GruposModule],
  controllers: [SesionesPracticaController, IntentosController],
  providers: [SesionesPracticaService, IntentosService, CodigosDeSesion],
})
export class ProgresoModule {}
