import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import { FiltroProblemDetails } from './comun/problem-details.filter.js';
import { COOKIE_DE_SESION } from './comun/acceso.js';
import { ValidacionPipe } from './comun/validacion.pipe.js';
import type { Configuracion } from './config/configuracion.js';
import { VERSION_API } from './version.js';

/**
 * Configuración común a main.ts, a las pruebas e2e y a la exportación del contrato OpenAPI,
 * para que las tres vean exactamente la misma API.
 */
export function configurarApp(app: NestFastifyApplication, config: Configuracion): OpenAPIObject {
  app.setGlobalPrefix('v1');
  app.useGlobalFilters(new FiltroProblemDetails());
  app.useGlobalPipes(new ValidacionPipe());
  // Solo el sitio puede leer las respuestas con la cookie de sesión (ADR-0021, sección 9).
  app.enableCors({
    origin: config.origenesWeb,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE'],
    exposedHeaders: ['Retry-After'],
  });
  app.enableCsrfProtection({ trustedOrigins: config.origenesWeb });

  const documento = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('API Braille')
      .setDescription(
        'Usuarios, contenidos y progreso del aplicativo de lectoescritura Braille. ' +
          'Los errores siguen RFC 9457 (application/problem+json).',
      )
      .setVersion(VERSION_API)
      .addCookieAuth(COOKIE_DE_SESION)
      .build(),
  );
  // Interfaz en /docs y contrato JSON en /docs-json.
  SwaggerModule.setup('docs', app, documento);
  return documento;
}
