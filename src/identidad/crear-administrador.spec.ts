import { vi } from 'vitest';
import { crearPrimerAdministrador } from './primer-administrador.js';

vi.mock(import('./primer-administrador.js'), async (original) => ({
  ...(await original()),
  crearPrimerAdministrador: vi.fn(),
}));

/** Ejecuta el archivo del comando, como lo hace Node, y devuelve lo que muestra y su código de salida. */
async function ejecutar(argumentos: string[], entorno: Record<string, string>, crea = true) {
  vi.resetModules();
  vi.spyOn(process, 'loadEnvFile').mockImplementation(() => {});
  for (const [nombre, valor] of Object.entries(entorno)) vi.stubEnv(nombre, valor);
  vi.mocked(crearPrimerAdministrador).mockResolvedValue(crea);
  let pantalla = '';
  const salida = vi.spyOn(process.stdout, 'write').mockImplementation((texto) => {
    pantalla += String(texto);
    return true;
  });
  const { argv, exitCode } = process;
  process.argv = ['node', 'crear-administrador.js', ...argumentos];
  try {
    await import('./crear-administrador.js');
    return { pantalla, codigo: process.exitCode };
  } finally {
    salida.mockRestore();
    process.argv = argv;
    process.exitCode = exitCode;
  }
}

describe('Archivo del comando (RF-56, ADR-0021, sección 10)', () => {
  const VALIDO = {
    DATABASE_URL: 'postgresql://prueba:prueba@localhost:5432/prueba',
    SECRETO_CODIGOS: 'x'.repeat(32),
  };
  beforeEach(() => void vi.clearAllMocks());
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('rechaza cualquier argumento sin repetirlo, aunque la configuración esté mal', async () => {
    const r = await ejecutar(['--contrasena', 'Braille-2026'], { DATABASE_URL: 'mala' });

    expect(r).toEqual({
      pantalla:
        'Este comando no recibe datos en la línea. Lo que escribió quedó en el historial de la ' +
        'terminal: si era una contraseña, no la use.\n',
      codigo: 1,
    });
    expect(crearPrimerAdministrador).not.toHaveBeenCalled();
  });

  it.each([
    ['production', true],
    ['development', false],
  ])('con NODE_ENV=%s, producción es %s', async (entorno, enProduccion) => {
    await ejecutar([], { ...VALIDO, NODE_ENV: entorno });

    expect(vi.mocked(crearPrimerAdministrador).mock.calls).toMatchObject([[{ enProduccion }]]);
  });

  it.each([
    [true, undefined],
    [false, 1],
  ])('si crea la cuenta: %s, el código de salida es %s', async (crea, codigo) => {
    expect((await ejecutar([], VALIDO, crea)).codigo).toBe(codigo);
  });
});
