import { Module } from '@nestjs/common';
import { ContenidosModule } from '../contenidos/contenidos.module.js';
import { GruposModule } from '../grupos/grupos.module.js';
import { IdentidadModule } from '../identidad/identidad.module.js';
import { CodigosDeSesion } from './codigos-de-sesion.js';
import { SesionesPracticaController } from './sesiones-practica.controller.js';
import { SesionesPracticaService } from './sesiones-practica.service.js';

/** Sesiones de práctica (RF-45, RF-39a). Los intentos y el avance llegan después. */
@Module({
  imports: [IdentidadModule, ContenidosModule, GruposModule],
  controllers: [SesionesPracticaController],
  providers: [SesionesPracticaService, CodigosDeSesion],
})
export class ProgresoModule {}
