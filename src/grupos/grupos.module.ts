import { Module } from '@nestjs/common';
import { IdentidadModule } from '../identidad/identidad.module.js';
import { EstudiantesController } from './estudiantes.controller.js';
import { GruposService } from './grupos.service.js';

/** Estudiantes de cada tutor (RF-27). Los grupos llegan con RF-31. */
@Module({
  imports: [IdentidadModule],
  controllers: [EstudiantesController],
  providers: [GruposService],
})
export class GruposModule {}
