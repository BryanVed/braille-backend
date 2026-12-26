import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ControlDeAcceso } from './control-de-acceso.guard.js';
import { CookieDeSesion } from './cookie-de-sesion.js';
import { EntradaService } from './entrada.service.js';
import { LimitesService } from './limites.service.js';
import { SesionAccesoController } from './sesion-acceso.controller.js';
import { SesionesService } from './sesiones.service.js';

/** Cuentas, roles y acceso. El control de acceso rige en toda la API. */
@Module({
  controllers: [SesionAccesoController],
  providers: [
    SesionesService,
    EntradaService,
    LimitesService,
    CookieDeSesion,
    { provide: APP_GUARD, useClass: ControlDeAcceso },
  ],
})
export class IdentidadModule {}
