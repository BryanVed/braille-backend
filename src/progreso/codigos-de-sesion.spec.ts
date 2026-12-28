import { randomInt } from 'node:crypto';
import { vi } from 'vitest';
import { CodigosDeSesion } from './codigos-de-sesion.js';

vi.mock('node:crypto', { spy: true });

describe('Código de una sesión de práctica (RF-39a)', () => {
  const codigos = new CodigosDeSesion();

  it('caso 255: son ocho números en dos grupos', () => {
    for (let vez = 0; vez < 100; vez++) expect(codigos.generar()).toMatch(/^\d{4}-\d{4}$/);
  });

  it('caso 255: conserva los ceros iniciales', () => {
    vi.mocked(randomInt).mockImplementationOnce(() => 42);

    expect(codigos.generar()).toBe('0000-0042');
  });
});
