/**
 * Carga los roles, la metodología por series, los módulos y los signos (RF-08, RF-29). No crea
 * cuentas. Se puede repetir: el contenedor la ejecuta en cada arranque, después de las migraciones.
 * Uso: pnpm db:cargar
 */
import { cargarDatosIniciales } from './carga-inicial/cargar-datos-iniciales.js';
import { cargarConfiguracion } from './config/configuracion.js';
import { PrismaService } from './prisma/prisma.service.js';

try {
  process.loadEnvFile();
} catch {
  // sin archivo .env
}

const db = new PrismaService(cargarConfiguracion());
try {
  await cargarDatosIniciales(db);
  console.log('Datos iniciales cargados');
} finally {
  await db.$disconnect();
}
