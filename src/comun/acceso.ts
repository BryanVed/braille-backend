import {
  applyDecorators,
  createParamDecorator,
  SetMetadata,
  type ExecutionContext,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { NombreRol } from './roles.js';

// Cada operación declara quién puede usarla (RF-29, ADR-0022). Lo aplica `ControlDeAcceso`, en
// `identidad`. Se declara en el método y no en la clase: así, uno nuevo no hereda permisos.
const ROLES = 'acceso:roles';
const PUBLICA = 'acceso:publica';
const SIN_ACTIVIDAD = 'acceso:sin-actividad';

/** Con `__Host-`, el navegador exige Secure y Path=/, y rechaza Domain (ADR-0021, sección 2). */
export const COOKIE_DE_SESION = '__Host-sesion_acceso';

/** Descripción en el contrato del 403 a toda petición que cambia datos desde otro origen. */
export const OTRO_ORIGEN = 'La petición viene de un sitio no autorizado (Problem Details).';

/** Exige una sesión con al menos uno de estos roles. */
export const Roles = (...roles: [NombreRol, ...NombreRol[]]): MethodDecorator =>
  applyDecorators(
    SetMetadata(ROLES, roles),
    ApiCookieAuth(),
    ApiUnauthorizedResponse({
      description: 'No hay una sesión abierta o ya venció (Problem Details).',
    }),
  );

/** No exige sesión. Admite 120 peticiones por minuto desde cada IP (RNF-06). */
export const Publica = (): MethodDecorator =>
  applyDecorators(
    SetMetadata(PUBLICA, true),
    ApiTooManyRequestsResponse({
      description: 'Se alcanzó un límite de frecuencia. Dice cuánto esperar (Problem Details).',
      headers: {
        'Retry-After': { description: 'Segundos que faltan.', schema: { type: 'integer' } },
      },
    }),
  );

/** La petición la hace el sitio solo: no cuenta como actividad de la persona (ADR-0021, sección 4). */
export const SinActividad = (): MethodDecorator => SetMetadata(SIN_ACTIVIDAD, true);

/** Lo que declara la operación, o nada si no declara o se contradice. */
export function accesoDe(operacion: object): 'publica' | NombreRol[] | undefined {
  const roles = Reflect.getMetadata(ROLES, operacion) as NombreRol[] | undefined;
  const esPublica = Reflect.hasMetadata(PUBLICA, operacion);
  if (esPublica) return roles ? undefined : 'publica';
  return roles;
}

export const cuentaComoActividad = (operacion: object): boolean =>
  !Reflect.hasMetadata(SIN_ACTIVIDAD, operacion);

export interface SesionVigente {
  id: string;
  usuario: { id: string; nombre: string };
  /** Los que tiene la cuenta y además permite la credencial. Nunca está vacío. */
  roles: NombreRol[];
  ultimaActividadEn: Date;
  venceEn: Date;
}

/** Sesión comprobada de cada petición en curso. */
const sesiones = new WeakMap<object, SesionVigente>();

export function guardarSesion(peticion: object, sesion: SesionVigente): void {
  sesiones.set(peticion, sesion);
}

/** Entrega solo lo que comprobó el control de acceso. No lee nada de la petición (ADR-0023). */
export function sesionDeLaPeticion(_: unknown, contexto: ExecutionContext): SesionVigente {
  const sesion = sesiones.get(contexto.switchToHttp().getRequest<object>());
  if (!sesion) throw new Error('@SesionActual necesita @Roles');
  return sesion;
}

/** La sesión de quien hace la petición. */
export const SesionActual = createParamDecorator(sesionDeLaPeticion);
