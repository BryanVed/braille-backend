import { Module } from '@nestjs/common';
import { ConfiguracionModule } from './config/configuracion.module.js';
import { GruposModule } from './grupos/grupos.module.js';
import { IdentidadModule } from './identidad/identidad.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ProgresoModule } from './progreso/progreso.module.js';
import { SaludModule } from './salud/salud.module.js';

/**
 * Monolito modular: un módulo por dominio. Orden de dependencias (ADR-0022):
 * identidad ← contenidos ← grupos ← progreso ← reportes. Lo comprueba `arquitectura.spec.ts`.
 */
@Module({
  imports: [
    ConfiguracionModule,
    PrismaModule,
    SaludModule,
    IdentidadModule,
    GruposModule,
    ProgresoModule,
  ],
})
export class AppModule {}
