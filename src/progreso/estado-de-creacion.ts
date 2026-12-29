import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { HttpAdapterHost, type AbstractHttpAdapter } from '@nestjs/core';
import { map } from 'rxjs';

/** Responde `201` si lo pedido es nuevo y `200` si era una repetición. Quita `esNueva` del cuerpo. */
@Injectable()
export class EstadoDeCreacion implements NestInterceptor {
  constructor(private readonly host: HttpAdapterHost<AbstractHttpAdapter>) {}

  intercept(contexto: ExecutionContext, siguiente: CallHandler<{ esNueva: boolean }>) {
    const respuesta = contexto.switchToHttp().getResponse<object>();
    return siguiente.handle().pipe(
      map(({ esNueva, ...cuerpo }) => {
        if (!esNueva) this.host.httpAdapter.status(respuesta, 200);
        return cuerpo;
      }),
    );
  }
}
