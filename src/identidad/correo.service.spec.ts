import type { Configuracion } from '../config/configuracion.js';
import { CorreoService } from './correo.service.js';

const CORREO = {
  para: 'ana@ejemplo.test',
  asunto: 'Cree una contraseña nueva',
  texto: 'Abra este enlace: http://localhost:5173/crear-contrasena#token-ficticio.',
};
const crear = (entorno: Configuracion['entorno']) =>
  new CorreoService({ entorno } as Configuracion);

describe('Envío de correos (RF-56, E4-17)', () => {
  let terminal: string[];
  beforeEach(() => {
    terminal = [];
    for (const salida of [process.stdout, process.stderr])
      vi.spyOn(salida, 'write').mockImplementation((texto) => terminal.push(String(texto)) > 0);
    for (const metodo of ['log', 'info', 'warn', 'error'] as const)
      vi.spyOn(console, metodo).mockImplementation(
        (...datos) => void terminal.push(datos.join(' ')),
      );
  });
  afterEach(() => void vi.restoreAllMocks());

  it.each(['development', 'test'] as const)('en %s muestra el correo en la terminal', async (e) => {
    const correo = crear(e);

    expect(correo.disponible).toBe(true);
    await correo.enviar(CORREO);

    for (const dato of Object.values(CORREO)) expect(terminal.join('\n')).toContain(dato);
    expect(terminal.join('\n')).toContain('Correo simulado');
  });

  it('en producción no está disponible, falla y no muestra nada', async () => {
    const correo = crear('production');

    expect(correo.disponible).toBe(false);
    await expect(correo.enviar(CORREO)).rejects.toThrow('No hay un servicio de correo');
    expect(terminal).toEqual([]);
  });
});
