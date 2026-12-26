import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { HttpAdapterHost, type AbstractHttpAdapter } from '@nestjs/core';
import { map, tap, type Observable } from 'rxjs';
import { COOKIE_DE_SESION } from '../comun/acceso.js';

/** Sin Max-Age ni Expires: el sitio no pide recordarla al cerrar el navegador (ADR-0021). */
const ATRIBUTOS = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' } as const;

@Injectable()
export class CookieDeSesion {
  constructor(private readonly host: HttpAdapterHost<AbstractHttpAdapter>) {}

  poner(respuesta: object, token: string): void {
    this.host.httpAdapter.setCookie(respuesta, COOKIE_DE_SESION, token, ATRIBUTOS);
  }

  borrar(respuesta: object): void {
    this.host.httpAdapter.clearCookie(respuesta, COOKIE_DE_SESION, ATRIBUTOS);
  }
}

/** Lo que devuelve una operación que abre una sesión. */
export interface RespuestaConSesion<T> {
  token: string;
  cuerpo: T;
}

/** Pone el token en la cookie y deja en la respuesta solo el cuerpo. Si la operación falla, no la toca. */
@Injectable()
export class PonerCookieDeSesion<T> implements NestInterceptor<RespuestaConSesion<T>, T> {
  constructor(private readonly cookie: CookieDeSesion) {}

  intercept(contexto: ExecutionContext, siguiente: CallHandler<RespuestaConSesion<T>>) {
    const respuesta = contexto.switchToHttp().getResponse<object>();
    return siguiente.handle().pipe(
      map(({ token, cuerpo }) => {
        this.cookie.poner(respuesta, token);
        return cuerpo;
      }),
    );
  }
}

/** Borra la cookie solo si la operación terminó bien: si falla, la persona puede repetir la salida. */
@Injectable()
export class BorrarCookieDeSesion implements NestInterceptor {
  constructor(private readonly cookie: CookieDeSesion) {}

  intercept(contexto: ExecutionContext, siguiente: CallHandler): Observable<unknown> {
    const respuesta = contexto.switchToHttp().getResponse<object>();
    return siguiente.handle().pipe(tap(() => this.cookie.borrar(respuesta)));
  }
}
