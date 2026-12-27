import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { CodigosService } from './codigos.service.js';
import { ControlDeAcceso } from './control-de-acceso.guard.js';
import { CookieDeSesion } from './cookie-de-sesion.js';
import { CorreoService } from './correo.service.js';
import { CuentasService } from './cuentas.service.js';
import { EnlacesService } from './enlaces.service.js';
import { EntradaService } from './entrada.service.js';
import { IdentidadService } from './identidad.service.js';
import { LimitesService } from './limites.service.js';
import { RecuperacionController } from './recuperacion.controller.js';
import { RecuperacionService } from './recuperacion.service.js';
import { SesionAccesoController } from './sesion-acceso.controller.js';
import { SesionesService } from './sesiones.service.js';
import { TutoresController } from './tutores.controller.js';
import { UsuariosController } from './usuarios.controller.js';

/** Cuentas, roles y acceso. El control de acceso rige en toda la API. */
@Module({
  controllers: [
    SesionAccesoController,
    RecuperacionController,
    UsuariosController,
    TutoresController,
  ],
  providers: [
    SesionesService,
    EntradaService,
    LimitesService,
    CorreoService,
    EnlacesService,
    RecuperacionService,
    CuentasService,
    CodigosService,
    IdentidadService,
    CookieDeSesion,
    { provide: APP_GUARD, useClass: ControlDeAcceso },
  ],
  exports: [IdentidadService],
})
export class IdentidadModule {}
