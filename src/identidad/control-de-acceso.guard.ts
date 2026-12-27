import {
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { HttpAdapterHost, type AbstractHttpAdapter } from '@nestjs/core';
// Ruta interna de Nest, la que usa `@Cookies`: el índice público no la exporta.
import { getRequestCookie } from '@nestjs/core/helpers/cookies/request-cookies.js';
import { accesoDe, COOKIE_DE_SESION, cuentaComoActividad, guardarSesion } from '../comun/acceso.js';
import { LimitesService } from './limites.service.js';
import { SesionesService } from './sesiones.service.js';

/**
 * Comprueba la sesión y el rol en todas las operaciones (RF-29, RN-01). Corre antes de validar los
 * datos. Una operación que no declara su acceso queda cerrada para todos. En las públicas no hay sesión
 * que comprobar: solo limita la frecuencia (RNF-06).
 */
@Injectable()
export class ControlDeAcceso implements CanActivate {
  private readonly registro = new Logger('Acceso');

  constructor(
    private readonly sesiones: SesionesService,
    private readonly limites: LimitesService,
    private readonly host: HttpAdapterHost<AbstractHttpAdapter>,
  ) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const operacion = contexto.getHandler();
    const nombre = `${contexto.getClass().name}.${operacion.name}`;
    const acceso = accesoDe(operacion);
    if (!acceso) {
      this.registro.error(`Declare @Roles o @Publica, solo uno: ${nombre}`);
      throw new Error('Operación sin acceso declarado');
    }
    const http = contexto.switchToHttp();
    if (acceso === 'publica') {
      this.limites.contarPeticion(nombre, http.getRequest<{ ip: string }>().ip);
      return true;
    }

    // La respuesta es de una persona: ninguna caché puede guardarla.
    this.host.httpAdapter.setHeader(http.getResponse<object>(), 'Cache-Control', 'no-store');

    const peticion = http.getRequest<object>();
    const ahora = new Date();
    const token = getRequestCookie(peticion, COOKIE_DE_SESION);
    const sesion = token ? await this.sesiones.buscar(token, ahora) : undefined;
    if (!sesion) throw sinSesion();
    if (!sesion.roles.some((rol) => acceso.includes(rol))) {
      throw new ForbiddenException(
        'Su sesión no permite esta acción. Si tiene otra cuenta u otra forma de entrar que la permita, salga y entre con ella.',
      );
    }

    let { ultimaActividadEn } = sesion;
    if (cuentaComoActividad(operacion)) {
      const registrada = await this.sesiones.registrarActividad(sesion.id, ahora);
      // Venció o se cerró mientras se comprobaba.
      if (!registrada) throw sinSesion();
      ultimaActividadEn = registrada;
    }
    guardarSesion(peticion, { ...sesion, ultimaActividadEn });
    return true;
  }
}

/** El mismo texto en todos los casos: no dice si la sesión existió. */
const sinSesion = () =>
  new UnauthorizedException(
    'No hay una sesión abierta o ya venció. Entre otra vez para continuar.',
  );
