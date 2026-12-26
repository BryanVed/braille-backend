/**
 * Crea el primer administrador (RF-56, ADR-0021, sección 10). Pide los datos en la terminal: no los
 * recibe como argumentos ni como variables de entorno. Se detiene si ya hay un administrador.
 * Uso: pnpm administrador:crear (en el contenedor, node dist/identidad/crear-administrador.js)
 */
import { cargarConfiguracion } from '../config/configuracion.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { crearPrimerAdministrador } from './primer-administrador.js';
import { Terminal } from './terminal.js';

const terminal = new Terminal();

async function ejecutar(): Promise<boolean> {
  // Va antes de leer la configuración: el aviso debe salir aunque esté mal.
  if (process.argv.length > 2) {
    terminal.decir(
      'Este comando no recibe datos en la línea. Lo que escribió quedó en el historial de la ' +
        'terminal: si era una contraseña, no la use.',
    );
    return false;
  }

  try {
    process.loadEnvFile();
  } catch {
    // sin archivo .env
  }
  const config = cargarConfiguracion();
  const db = new PrismaService(config);
  try {
    const enProduccion = config.entorno === 'production';
    return await crearPrimerAdministrador({ db, terminal, enProduccion });
  } finally {
    await db.$disconnect();
  }
}

if (!(await ejecutar())) process.exitCode = 1;
