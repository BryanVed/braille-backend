import {
  AUTORIZACION_ACUDIENTE,
  AUTORIZACION_DATOS,
  VERSION_FICTICIA,
} from './autorizacion-datos.js';

describe('Textos de la autorización de datos (RNF-05, RN-14)', () => {
  it('el titular y el acudiente aceptan textos distintos, cada uno con su versión', () => {
    expect(AUTORIZACION_ACUDIENTE.texto).not.toBe(AUTORIZACION_DATOS.texto);
    expect(AUTORIZACION_ACUDIENTE.version).not.toBe(AUTORIZACION_DATOS.version);
  });

  it.each([
    ['titular', AUTORIZACION_DATOS],
    ['acudiente', AUTORIZACION_ACUDIENTE],
  ])('el del %s sigue siendo ficticio, lo dice y su versión cabe en la base', (_quien, texto) => {
    expect(texto.esFicticia).toBe(true);
    expect(texto.texto).toContain('TEXTO FICTICIO');
    expect(texto.version.startsWith(VERSION_FICTICIA)).toBe(true);
    expect(texto.version.length).toBeLessThanOrEqual(20);
  });
});
