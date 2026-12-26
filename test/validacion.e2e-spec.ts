import {
  BadRequestException,
  Body,
  Controller,
  createParamDecorator,
  Get,
  HttpException,
  InternalServerErrorException,
  Param,
  Post,
  Query,
  RawBody,
  Req,
  Res,
} from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { z } from 'zod';
import { Publica } from '../src/comun/acceso.js';
import { crearApp } from './soporte/crear-app.js';
import { entradasSinEsquema } from './soporte/entradas-sin-esquema.js';

const ID = '00000000-0000-4000-8000-000000000001';
const CLAVE = 'secreto1';

const esquemaCuerpo = z.strictObject({
  nombre: z
    .string({ error: 'Escriba el nombre.' })
    .min(1, 'Escriba el nombre.')
    .max(100, 'El nombre admite hasta 100 caracteres.'),
  clave: z
    .string({ error: 'Escriba la clave.' })
    .min(8, 'La clave debe tener al menos 8 caracteres.')
    .max(128, 'La clave admite hasta 128 caracteres.'),
});
const esquemaConsulta = z.strictObject({
  orden: z.enum(['nombre', 'fecha'], { error: 'Ordene por nombre o por fecha.' }).optional(),
});
const esquemaId = z.uuid({ error: 'El identificador no es válido.' });

/** Lo que recibió cada operación que llegó a ejecutarse. */
const recibido: unknown[] = [];

@Controller('prueba')
class ControladorDePrueba {
  @Publica()
  @Post(':id')
  crear(
    @Param('id', { schema: esquemaId }) id: string,
    @Query({ schema: esquemaConsulta }) consulta: z.infer<typeof esquemaConsulta>,
    @Body({ schema: esquemaCuerpo }) cuerpo: z.infer<typeof esquemaCuerpo>,
  ): void {
    recibido.push({ id, consulta, cuerpo });
  }
}

@Controller('sin-esquema')
class ControladorSinEsquema {
  @Publica()
  @Post('cuerpo')
  cuerpo(@Body() cuerpo: unknown): void {
    recibido.push(cuerpo);
  }

  @Publica()
  @Get('consulta')
  consulta(@Query('orden') orden: string): void {
    recibido.push(orden);
  }

  @Publica()
  @Get('ruta/:id')
  ruta(@Param('id') id: string): void {
    recibido.push(id);
  }

  @Publica()
  @Post('completa')
  completa(@Req() peticion: unknown, @RawBody() crudo: unknown): void {
    recibido.push(peticion, crudo);
  }
}

const CuerpoCompleto = createParamDecorator(
  (_: unknown, contexto: ExecutionContext) =>
    contexto.switchToHttp().getRequest<{ body: unknown }>().body,
);

/** Tienen esquema, pero dejan pasar datos que el contrato no nombra o leen la petición por otro lado. */
@Controller('abiertas')
class ControladorConEntradasAbiertas {
  @Publica()
  @Post('parcial')
  parcial(@Body('nombre', { schema: z.string() }) nombre: string): void {
    recibido.push(nombre);
  }

  @Publica()
  @Post('no-estricta')
  noEstricta(@Body({ schema: z.object({ nombre: z.string() }) }) cuerpo: unknown): void {
    recibido.push(cuerpo);
  }

  @Publica()
  @Post('interior')
  interior(
    @Body({ schema: z.strictObject({ lista: z.array(z.object({ a: z.string() })) }) })
    cuerpo: unknown,
  ): void {
    recibido.push(cuerpo);
  }

  @Publica()
  @Post('respuesta')
  respuesta(@Res({ passthrough: true }) respuesta: unknown): void {
    recibido.push(respuesta);
  }

  @Publica()
  @Post('decorador')
  decorador(@CuerpoCompleto() cuerpo: unknown): void {
    recibido.push(cuerpo);
  }
}

@Controller('mensajes')
class ControladorDeMensajes {
  @Publica()
  @Post()
  sinMensajePropio(
    @Body({ schema: z.strictObject({ edad: z.number() }) }) cuerpo: { edad: number },
  ): void {
    recibido.push(cuerpo);
  }

  @Publica()
  @Get(':numero')
  parametroSinMensaje(@Param('numero', { schema: z.number() }) numero: number): void {
    recibido.push(numero);
  }
}

@Controller('fallas')
class ControladorDeFallas {
  @Publica()
  @Get('inesperada/:id')
  inesperada(): void {
    throw Object.assign(new TypeError('Ya existe ana@ejemplo.test'), {
      code: 'P2002',
      meta: { correo: 'ana@ejemplo.test' },
      cause: new Error('clave de ana@ejemplo.test'),
    });
  }

  @Publica()
  @Get('traza-falsa')
  trazaFalsa(): void {
    throw new Error('privado\n    at ana@ejemplo.test:1:2');
  }

  @Publica()
  @Get('datos-en-tipo-y-codigo')
  datosEnTipoYCodigo(): void {
    throw Object.assign(new Error('privado'), {
      name: 'ana@ejemplo.test',
      code: 'ana@ejemplo.test',
    });
  }

  @Publica()
  @Get('mensaje-cambiado')
  mensajeCambiado(): void {
    const error = new Error('privado\n    at ana@ejemplo.test:1:2');
    // V8 arma la traza la primera vez que se lee: aquí queda con el mensaje anterior.
    void error.stack;
    error.message = 'otro';
    throw error;
  }

  @Publica()
  @Get('generica')
  generica(): void {
    throw new HttpException('Corrija el nombre.', 400);
  }

  @Publica()
  @Get('lista')
  lista(): void {
    throw new BadRequestException({ message: [{ valor: 'ana@ejemplo.test' }] });
  }

  @Publica()
  @Get('interna')
  interna(): void {
    throw new InternalServerErrorException('db:5432');
  }
}

describe('Entradas y errores (ADR-0023, RNF-06)', () => {
  let app: NestFastifyApplication;
  const registro: string[] = [];

  beforeAll(async () => {
    app = await crearApp({
      baseResponde: false,
      registro,
      controladores: [
        ControladorDePrueba,
        ControladorSinEsquema,
        ControladorConEntradasAbiertas,
        ControladorDeMensajes,
        ControladorDeFallas,
      ],
    });
  });

  afterAll(() => app?.close());

  beforeEach(() => {
    recibido.length = 0;
    registro.length = 0;
  });

  const enviar = (payload: unknown, { id = ID, consulta = '' } = {}) =>
    app.inject({
      method: 'POST',
      url: `/v1/prueba/${id}${consulta}`,
      payload: payload as object,
    });

  /** Cuerpo exacto de un 400 de validación. */
  const invalida = (
    errores: { campo: string; mensaje: string }[],
    instance = `/v1/prueba/${ID}`,
  ) => ({
    type: 'about:blank',
    title: 'Solicitud inválida',
    status: 400,
    instance,
    errores,
  });

  describe('validación', () => {
    it('entrega a la operación los datos válidos', async () => {
      const r = await enviar({ nombre: 'Ana', clave: CLAVE }, { consulta: '?orden=fecha' });

      expect(r.statusCode).toBe(201);
      expect(recibido).toEqual([
        { id: ID, consulta: { orden: 'fecha' }, cuerpo: { nombre: 'Ana', clave: CLAVE } },
      ]);
    });

    it.each([
      ['nombre', 1],
      ['nombre', 100],
      ['clave', 8],
      ['clave', 128],
    ])('acepta %s de %i caracteres', async (campo, largo) => {
      const r = await enviar({ nombre: 'Ana', clave: CLAVE, [campo]: 'x'.repeat(largo) });

      expect(r.statusCode).toBe(201);
      expect(recibido).toHaveLength(1);
    });

    it.each([
      ['nombre', 0, 'Escriba el nombre.'],
      ['nombre', 101, 'El nombre admite hasta 100 caracteres.'],
      ['clave', 7, 'La clave debe tener al menos 8 caracteres.'],
      ['clave', 129, 'La clave admite hasta 128 caracteres.'],
    ])('rechaza %s de %i caracteres y dice qué corregir', async (campo, largo, mensaje) => {
      const r = await enviar({ nombre: 'Ana', clave: CLAVE, [campo]: 'x'.repeat(largo) });

      expect(r.statusCode).toBe(400);
      expect(r.headers['content-type']).toContain('application/problem+json');
      expect(r.json()).toEqual(invalida([{ campo, mensaje }]));
      expect(recibido).toEqual([]);
    });

    it('no repite el valor rechazado', async () => {
      const r = await enviar({ nombre: 'Ana', clave: 'secre-7' });

      expect(r.statusCode).toBe(400);
      expect(recibido).toEqual([]);
      expect(r.json().errores).toEqual([
        { campo: 'clave', mensaje: 'La clave debe tener al menos 8 caracteres.' },
      ]);
      expect(r.body).not.toContain('secre-7');
    });

    it.each(['rol', 'prototype', 'constructor'])(
      'rechaza un campo que el contrato no nombra (%s), sin repetirlo',
      async (campo) => {
        const r = await enviar({ nombre: 'Ana', clave: CLAVE, [campo]: 'administrador' });

        expect(r.statusCode).toBe(400);
        expect(r.json()).toEqual(
          invalida([
            {
              campo: 'cuerpo',
              mensaje: 'Se envió un dato que no se esperaba. Revise los datos e intente de nuevo.',
            },
          ]),
        );
        expect(recibido).toEqual([]);
      },
    );

    it('informa todos los campos por corregir', async () => {
      const r = await enviar({ nombre: '', clave: 'secre-7' });

      expect(r.statusCode).toBe(400);
      expect(r.json()).toEqual(
        invalida([
          { campo: 'nombre', mensaje: 'Escriba el nombre.' },
          { campo: 'clave', mensaje: 'La clave debe tener al menos 8 caracteres.' },
        ]),
      );
      expect(recibido).toEqual([]);
    });

    it.each([
      ['sin cuerpo', undefined],
      ['con una lista', []],
    ])('rechaza una petición %s', async (_, cuerpo) => {
      const r = await enviar(cuerpo);

      expect(r.statusCode).toBe(400);
      expect(r.json()).toEqual(
        invalida([
          {
            campo: 'cuerpo',
            mensaje:
              'Faltan los datos o no tienen el formato esperado. Revíselos e intente de nuevo.',
          },
        ]),
      );
      expect(recibido).toEqual([]);
    });

    it('rechaza un parámetro de ruta inválido', async () => {
      const r = await enviar({ nombre: 'Ana', clave: CLAVE }, { id: 'abc' });

      expect(r.statusCode).toBe(400);
      expect(r.json()).toEqual(
        invalida([{ campo: 'id', mensaje: 'El identificador no es válido.' }], '/v1/prueba/abc'),
      );
      expect(recibido).toEqual([]);
    });

    it.each([
      ['?orden=precio', 'orden', 'Ordene por nombre o por fecha.'],
      [
        '?extra=1',
        'consulta',
        'Se envió un dato que no se esperaba. Revise los datos e intente de nuevo.',
      ],
      [
        '?__proto__=1',
        'consulta',
        'Se envió un dato que no se esperaba. Revise los datos e intente de nuevo.',
      ],
    ])('rechaza la consulta %s', async (consulta, campo, mensaje) => {
      const r = await enviar({ nombre: 'Ana', clave: CLAVE }, { consulta });

      expect(r.statusCode).toBe(400);
      expect(r.json()).toEqual(invalida([{ campo, mensaje }]));
      expect(recibido).toEqual([]);
    });

    it('usa un texto propio cuando la regla no trae mensaje', async () => {
      const r = await app.inject({
        method: 'POST',
        url: '/v1/mensajes',
        payload: { edad: 'nueve' },
      });

      expect(r.statusCode).toBe(400);
      expect(r.json().errores).toEqual([{ campo: 'edad', mensaje: 'Revise este dato.' }]);
      expect(recibido).toEqual([]);
    });

    it('usa el mismo texto en un parámetro que trae su propio esquema', async () => {
      const r = await app.inject({ method: 'GET', url: '/v1/mensajes/uno' });

      expect(r.statusCode).toBe(400);
      expect(r.json().errores).toEqual([{ campo: 'numero', mensaje: 'Revise este dato.' }]);
      expect(recibido).toEqual([]);
    });
  });

  describe('operaciones sin esquema', () => {
    it.each([
      ['POST', '/v1/sin-esquema/cuerpo', 'body'],
      ['GET', '/v1/sin-esquema/consulta?orden=fecha', 'query orden'],
      ['GET', '/v1/sin-esquema/ruta/1', 'param id'],
    ] as const)('%s %s no se ejecuta y el registro dice qué falta', async (method, url, falta) => {
      const r = await app.inject({ method, url, ...(method === 'POST' && { payload: { a: 1 } }) });

      expect(r.statusCode).toBe(500);
      expect(r.json()).toEqual({
        type: 'about:blank',
        title: 'Error interno',
        status: 500,
        instance: url.split('?')[0],
      });
      expect(recibido).toEqual([]);
      expect(registro.join('\n')).toContain(`Falta el esquema de Zod: ${falta}`);
    });

    it('la revisión de rutas las encuentra', () => {
      expect(entradasSinEsquema(app).sort()).toEqual([
        'ControladorConEntradasAbiertas.decorador: decorador propio',
        'ControladorConEntradasAbiertas.interior: BODY',
        'ControladorConEntradasAbiertas.noEstricta: BODY',
        'ControladorConEntradasAbiertas.parcial: BODY',
        'ControladorConEntradasAbiertas.respuesta: RESPONSE',
        'ControladorSinEsquema.completa: RAW_BODY',
        'ControladorSinEsquema.completa: REQUEST',
        'ControladorSinEsquema.consulta: QUERY',
        'ControladorSinEsquema.cuerpo: BODY',
        'ControladorSinEsquema.ruta: PARAM',
      ]);
    });

    it('la API no tiene ninguna', async () => {
      // El registrador de Nest es global: con el mismo arreglo, las pruebas siguientes lo conservan.
      const real = await crearApp({ registro });
      try {
        expect(entradasSinEsquema(real)).toEqual([]);
      } finally {
        await real.close();
      }
    });
  });

  describe('errores', () => {
    const crudo = (contentType: string, payload: string) =>
      app.inject({
        method: 'POST',
        url: `/v1/prueba/${ID}?clave=abc123`,
        headers: { 'content-type': contentType },
        payload,
      });

    it('una ruta inexistente no repite la consulta', async () => {
      const r = await app.inject({ method: 'GET', url: '/v1/no-existe?token=abc123' });

      expect(r.statusCode).toBe(404);
      expect(r.json()).toEqual({
        type: 'about:blank',
        title: 'Recurso no encontrado',
        status: 404,
        detail: 'No existe la ruta GET /v1/no-existe',
        instance: '/v1/no-existe',
      });
    });

    it('tampoco la repite con un método que lleva guion', async () => {
      const r = await app.inject({
        method: 'M-SEARCH' as 'GET',
        url: '/v1/no-existe?token=abc123',
      });

      expect(r.statusCode).toBe(404);
      expect(r.json().detail).toBe('No existe la ruta M-SEARCH /v1/no-existe');
      expect(r.body).not.toContain('abc123');
    });

    it('una dirección mal codificada recibe un error en español, sin la consulta', async () => {
      const r = await app.inject({ method: 'GET', url: '/v1/mal%ZZ?token=abc123' });

      expect(r.statusCode).toBe(400);
      expect(r.headers['content-type']).toContain('application/problem+json');
      expect(r.json()).toEqual({
        type: 'about:blank',
        title: 'Solicitud inválida',
        status: 400,
        detail: 'La dirección no es válida. Revísela e intente de nuevo.',
        instance: '/v1/mal%ZZ',
      });
    });

    it('una dirección muy larga tampoco repite la consulta', async () => {
      const url = `/v1/mensajes/${'1'.repeat(101)}`;
      const r = await app.inject({ method: 'GET', url: `${url}?token=abc123` });

      expect(r.statusCode).toBe(414);
      expect(r.json()).toEqual({
        type: 'about:blank',
        title: 'Dirección demasiado larga',
        status: 414,
        detail: 'La dirección no es válida. Revísela e intente de nuevo.',
        instance: url,
      });
    });

    it('un error de una ruta que existe tampoco la repite', async () => {
      const r = await app.inject({ method: 'GET', url: '/v1/salud?clave=x' });

      expect(r.statusCode).toBe(503);
      expect(r.json()).toEqual({
        type: 'about:blank',
        title: 'Servicio no disponible',
        status: 503,
        detail: 'La base de datos no responde.',
        instance: '/v1/salud',
      });
    });

    it.each([
      ['JSON incompleto', 'application/json', '{"nombre":'],
      ['JSON vacío', 'application/json', ''],
      ['JSON con __proto__', 'application/json', '{"__proto__":{"rol":"administrador"}}'],
    ])('explica en español un %s', async (_, tipo, payload) => {
      const r = await crudo(tipo, payload);

      expect(r.statusCode).toBe(400);
      expect(r.json()).toEqual({
        type: 'about:blank',
        title: 'Solicitud inválida',
        status: 400,
        detail: 'No se pudieron leer los datos enviados. Intente de nuevo.',
        instance: `/v1/prueba/${ID}`,
      });
      expect(recibido).toEqual([]);
    });

    it('explica en español un formato no admitido', async () => {
      const r = await crudo('application/xml', '<a/>');

      expect(r.statusCode).toBe(415);
      expect(r.json()).toEqual({
        type: 'about:blank',
        title: 'Formato no admitido',
        status: 415,
        detail: 'Los datos se enviaron en un formato que no se admite. Intente de nuevo.',
        instance: `/v1/prueba/${ID}`,
      });
    });

    it('limita el cuerpo a 1 048 576 bytes', async () => {
      const deBytes = (n: number) => {
        const base = JSON.stringify({ nombre: '', clave: CLAVE });
        return base.replace('""', `"${'x'.repeat(n - base.length)}"`);
      };
      const enElLimite = await crudo('application/json', deBytes(1_048_576));
      const pasado = await crudo('application/json', deBytes(1_048_577));

      expect(enElLimite.statusCode).toBe(400);
      expect(recibido).toEqual([]);
      expect(enElLimite.json().errores).toEqual([
        { campo: 'nombre', mensaje: 'El nombre admite hasta 100 caracteres.' },
      ]);
      expect(pasado.statusCode).toBe(413);
      expect(pasado.json()).toEqual({
        type: 'about:blank',
        title: 'Datos demasiado grandes',
        status: 413,
        detail: 'Los datos enviados superan el tamaño permitido. Envíe menos contenido.',
        instance: `/v1/prueba/${ID}`,
      });
    });

    it('un error inesperado no muestra su mensaje ni lo deja en el registro', async () => {
      const r = await app.inject({ method: 'GET', url: '/v1/fallas/inesperada/luis?token=abc123' });

      expect(r.statusCode).toBe(500);
      expect(r.json()).toEqual({
        type: 'about:blank',
        title: 'Error interno',
        status: 500,
        instance: '/v1/fallas/inesperada/luis',
      });
      const texto = registro.join('\n');
      expect(texto).toContain('GET /v1/fallas/inesperada/:id: TypeError P2002');
      expect(texto).toContain('validacion.e2e-spec');
      expect(texto).not.toMatch(/ana@ejemplo\.test|luis|abc123/);
    });

    it.each(['traza-falsa', 'datos-en-tipo-y-codigo', 'mensaje-cambiado'])(
      'el registro no copia datos escondidos en la traza, el tipo o el código (%s)',
      async (falla) => {
        const r = await app.inject({ method: 'GET', url: `/v1/fallas/${falla}` });

        expect(r.statusCode).toBe(500);
        expect(registro.join('\n')).toContain(`GET /v1/fallas/${falla}: Error`);
        expect(registro.join('\n') + r.body).not.toMatch(/ana@ejemplo\.test|privado/);
      },
    );

    it('conserva el mensaje de un 400 que escribió el equipo', async () => {
      const r = await app.inject({ method: 'GET', url: '/v1/fallas/generica' });

      expect(r.statusCode).toBe(400);
      expect(r.json().detail).toBe('Corrija el nombre.');
    });

    it('`errores` solo lleva los de la validación', async () => {
      const r = await app.inject({ method: 'GET', url: '/v1/fallas/lista' });

      expect(r.statusCode).toBe(400);
      expect(r.json()).not.toHaveProperty('errores');
      expect(r.body).not.toContain('ana@ejemplo.test');
    });

    it('un 500 lanzado a propósito tampoco muestra su detalle, y se registra', async () => {
      const r = await app.inject({ method: 'GET', url: '/v1/fallas/interna' });

      expect(r.statusCode).toBe(500);
      expect(r.json()).toEqual({
        type: 'about:blank',
        title: 'Error interno',
        status: 500,
        instance: '/v1/fallas/interna',
      });
      expect(registro.join('\n')).toContain('GET /v1/fallas/interna: InternalServerErrorException');
      expect(registro.join('\n')).not.toContain('db:5432');
    });
  });
});
