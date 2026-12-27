import { randomInt } from 'node:crypto';
import { vi } from 'vitest';
import type { Configuracion } from '../config/configuracion.js';
import { Prisma } from '../generated/prisma/client.js';
import { CodigosService } from './codigos.service.js';

vi.mock(import('node:crypto'), async (original) => {
  const real = await original();
  return { ...real, randomInt: vi.fn(real.randomInt) as unknown as typeof real.randomInt };
});

const conSecreto = (secretoCodigos: string) =>
  new CodigosService({ secretoCodigos } as Configuracion);

/** El error que da Prisma cuando un índice único rechaza la fila. */
const repetido = (index: string) =>
  new Prisma.PrismaClientKnownRequestError('Dato repetido', {
    code: 'P2002',
    clientVersion: 'prueba',
    meta: { driverAdapterError: { cause: { constraint: { index } } } },
  });
const CODIGO_REPETIDO = repetido('uq_usuario_codigo_acceso');

describe('Código de acceso (RF-27, RN-06, ADR-0024)', () => {
  const codigos = conSecreto('secreto-ficticio-de-32-caracteres');
  beforeEach(() => void vi.mocked(randomInt).mockClear());

  describe('caso 155: seis cifras al azar, como texto', () => {
    it.each([
      [0, '000000'],
      [42, '000042'],
      [999_999, '999999'],
    ])('el número %i es el código %s', (numero, codigo) => {
      vi.mocked(randomInt).mockImplementationOnce(() => numero);

      expect(codigos.generar()).toBe(codigo);
    });

    it('sale del generador criptográfico, con todos los valores posibles', () => {
      const generados = Array.from({ length: 2_000 }, () => codigos.generar());

      expect(generados.filter((codigo) => !/^[0-9]{6}$/.test(codigo))).toEqual([]);
      // Con la misma probabilidad para cada uno, casi no hay repetidos.
      expect(new Set(generados).size).toBeGreaterThan(1_950);
      expect(vi.mocked(randomInt).mock.calls).toHaveLength(2_000);
      expect(vi.mocked(randomInt).mock.calls.every((c) => c[0] === 0 && Number(c[1]) === 1e6)).toBe(
        true,
      );
    });
  });

  it('caso 156: la huella es HMAC-SHA-256 y cambia con el secreto', () => {
    // Calculada aparte con `openssl dgst -sha256 -hmac`.
    expect(codigos.huella('000042')).toBe(
      '9d1e8f0d3e240fe55a9bb87b619df44010987ba6b9827ebbcfb6920c43f4af71',
    );
    expect(codigos.huella('000042')).not.toBe(codigos.huella('42'));
    expect(conSecreto('otro-secreto-ficticio-de-32-letras').huella('000042')).not.toBe(
      codigos.huella('000042'),
    );
  });

  describe('caso 157: un código que ya es de otra cuenta', () => {
    it('repite el trabajo completo con otro código y su huella', async () => {
      const usados: { texto: string; huella: string }[] = [];

      const resultado = await codigos.conCodigoNuevo((codigo) => {
        usados.push(codigo);
        return usados.length < 5 ? Promise.reject(CODIGO_REPETIDO) : Promise.resolve(codigo.texto);
      });

      expect(usados).toHaveLength(5);
      expect(new Set(usados.map(({ texto }) => texto)).size).toBeGreaterThan(1);
      expect(usados.every(({ texto, huella }) => huella === codigos.huella(texto))).toBe(true);
      expect(resultado).toBe(usados[4]!.texto);
    });

    it('tras 5 intentos fallidos, falla', async () => {
      const trabajo = vi.fn(() => Promise.reject(CODIGO_REPETIDO));

      await expect(codigos.conCodigoNuevo(trabajo)).rejects.toBe(CODIGO_REPETIDO);
      expect(trabajo).toHaveBeenCalledTimes(5);
    });

    it.each([
      ['otro dato repetido', repetido('Usuario_correo_key')],
      ['otra falla', new Error('caída')],
    ])('con %s no lo intenta otra vez', async (_caso, error) => {
      const trabajo = vi.fn(() => Promise.reject(error));

      await expect(codigos.conCodigoNuevo(trabajo)).rejects.toBe(error);
      expect(trabajo).toHaveBeenCalledTimes(1);
    });
  });
});
