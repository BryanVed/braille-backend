import { randomInt } from 'node:crypto';
import { vi } from 'vitest';
import { generarSeudonimo, PALABRAS } from './seudonimo.js';

vi.mock(import('node:crypto'), async (original) => {
  const real = await original();
  return { ...real, randomInt: vi.fn(real.randomInt) as unknown as typeof real.randomInt };
});

describe('caso 184: seudónimo de un registro previo (RF-27, RN-05)', () => {
  it('es una palabra de la lista y cuatro cifras', () => {
    const generados = Array.from({ length: 2_000 }, generarSeudonimo);

    for (const seudonimo of generados) {
      const [palabra, cifras, ...sobra] = seudonimo.split(' ');
      expect(PALABRAS).toContain(palabra);
      expect(cifras).toMatch(/^[0-9]{4}$/);
      expect(sobra).toEqual([]);
    }
    expect(new Set(generados).size).toBeGreaterThan(1_900);
    expect(new Set(generados.map((s) => s.split(' ')[0])).size).toBe(PALABRAS.length);
  });

  it('las cifras no parecen un año de nacimiento', () => {
    vi.mocked(randomInt).mockClear();
    generarSeudonimo();

    expect(vi.mocked(randomInt).mock.calls).toEqual([[PALABRAS.length], [2100, 10_000]]);
  });

  it('las palabras son distintas, se leen solas y ninguna trae cifras', () => {
    expect(new Set(PALABRAS).size).toBe(PALABRAS.length);
    for (const palabra of PALABRAS) expect(palabra).toMatch(/^\p{Lu}\p{Ll}+$/u);
  });
});
