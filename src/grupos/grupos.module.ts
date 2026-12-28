import { Module } from '@nestjs/common';
import { ContenidosModule } from '../contenidos/contenidos.module.js';
import { IdentidadModule } from '../identidad/identidad.module.js';
import { EstudiantesController } from './estudiantes.controller.js';
import { GruposDeTutorService } from './grupos-de-tutor.service.js';
import { GruposController } from './grupos.controller.js';
import { GruposService } from './grupos.service.js';

/** Estudiantes de cada tutor (RF-27) y sus grupos (RF-31). */
@Module({
  imports: [IdentidadModule, ContenidosModule],
  controllers: [EstudiantesController, GruposController],
  providers: [GruposService, GruposDeTutorService],
  exports: [GruposService],
})
export class GruposModule {}
