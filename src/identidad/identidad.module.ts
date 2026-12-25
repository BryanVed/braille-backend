import { Module } from '@nestjs/common';
import { SesionesService } from './sesiones.service.js';

/** Cuentas, roles y acceso. Todavía no exporta nada ni tiene endpoints. */
@Module({ providers: [SesionesService] })
export class IdentidadModule {}
