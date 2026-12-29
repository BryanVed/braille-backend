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
  /** Base real, en lugar de la simulada. */
  base?: PrismaService;
  /** Controladores que solo existen en la prueba. */
  controladores?: Type[];
  /** Recibe cada línea que la API escribe en el registro, con todos sus argumentos. */
  registro?: string[];
  /** Recibe el nombre de cada operación que llega a la base simulada. */
  consultas?: string[];
}

/** Levanta la API completa con Fastify. Sin `base`, la base de datos es simulada y no tiene cuentas ni sesiones. */
export async function crearApp({
  baseResponde = true,
  controladores = [],
  registro = [],
  consultas = [],
  base,
}: Opciones = {}): Promise<NestFastifyApplication> {
  process.env.DATABASE_URL ??= 'postgresql://prueba:prueba@localhost:5432/prueba';
  // Obligatorio cuando una prueba levanta la API como en producción.
  process.env.SECRETO_CODIGOS ??= 'secreto-ficticio-de-las-pruebas-1';
  const anotar = (...datos: unknown[]): void => {
    registro.push(datos.map((d) => (typeof d === 'string' ? d : inspect(d))).join(' '));
  };
  const registrador: LoggerService = {
    log: anotar,
    warn: anotar,
    error: anotar,
    fatal: anotar,
    debug: anotar,
    verbose: anotar,
  };
  const responder = (consulta: string, valor: unknown) => () => {
    consultas.push(consulta);
    return baseResponde ? Promise.resolve(valor) : Promise.reject(new Error('caída'));
  };

  const simulada = {
    $queryRaw: responder('$queryRaw', []),
    $transaction: (trabajo: (tx: unknown) => Promise<unknown>) => trabajo(simulada),
    $disconnect: () => Promise.resolve(),
    usuario: { findUnique: responder('usuario', null) },
    sesionPractica: { findFirst: responder('sesionPractica', null) },
    tokenRecuperacion: { findUnique: responder('tokenRecuperacion', null) },
    sesionAcceso: {
      findUnique: responder('findUnique', null),
      updateMany: responder('updateMany', { count: 0 }),
      deleteMany: responder('deleteMany', { count: 0 }),
    },
  };

  const modulo = await Test.createTestingModule({
    imports: [AppModule],
    controllers: controladores,
  })
    .setLogger(registrador)
    .overrideProvider(PrismaService)
    .useValue(base ?? simulada)
    .compile();
  const app = modulo.createNestApplication<NestFastifyApplication>(new AdaptadorFastify());
  configurarApp(app, app.get<Configuracion>(CONFIGURACION));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}
