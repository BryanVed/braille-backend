import { inspect } from 'node:util';
import type { LoggerService, Type } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module.js';
import { AdaptadorFastify } from '../../src/comun/adaptador-fastify.js';
import { CONFIGURACION, type Configuracion } from '../../src/config/configuracion.js';
import { configurarApp } from '../../src/configurar-app.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';

interface Opciones {
  baseResponde?: boolean;
  /** Controladores que solo existen en la prueba. */
  controladores?: Type[];
  /** Recibe cada línea que la API escribe en el registro, con todos sus argumentos. */
  registro?: string[];
}

/** Levanta la API completa con Fastify, pero con una base de datos simulada. */
export async function crearApp({
  baseResponde = true,
  controladores = [],
  registro = [],
}: Opciones = {}): Promise<NestFastifyApplication> {
  process.env.DATABASE_URL ??= 'postgresql://prueba:prueba@localhost:5432/prueba';
  const anotar = (...datos: unknown[]): void => {
    registro.push(datos.map((d) => (typeof d === 'string' ? d : inspect(d))).join(' '));
  };
  const registrador: LoggerService = { log: () => {}, warn: anotar, error: anotar, fatal: anotar };

  const modulo = await Test.createTestingModule({
    imports: [AppModule],
    controllers: controladores,
  })
    .setLogger(registrador)
    .overrideProvider(PrismaService)
    .useValue({
      $queryRaw: () => (baseResponde ? Promise.resolve([1]) : Promise.reject(new Error('caída'))),
      $disconnect: () => Promise.resolve(),
    })
    .compile();
  const app = modulo.createNestApplication<NestFastifyApplication>(new AdaptadorFastify());
  configurarApp(app, app.get<Configuracion>(CONFIGURACION));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}
