import { cargarConfiguracion, SECRETO_DE_DESARROLLO } from './configuracion.js';

const base = { DATABASE_URL: 'postgresql://braille:braille@localhost:5432/braille' };

describe('cargarConfiguracion', () => {
  it('aplica valores por defecto', () => {
    expect(cargarConfiguracion(base)).toEqual({
      entorno: 'development',
      puerto: 3000,
      urlBaseDeDatos: base.DATABASE_URL,
      origenesWeb: ['http://localhost:5173'],
      secretoCodigos: SECRETO_DE_DESARROLLO,
    });
  });

  it('usa el puerto que asigna Railway y separa los orígenes', () => {
    const config = cargarConfiguracion({
      ...base,
      PORT: '8080',
      ORIGENES_WEB: 'https://braille.up.railway.app, http://localhost:5173',
    });
    expect(config.puerto).toBe(8080);
    expect(config.origenesWeb).toEqual(['https://braille.up.railway.app', 'http://localhost:5173']);
  });

  it.each([
    '',
    ' , ',
    '*',
    'https://*.ejemplo.test',
    'https://sitio.ejemplo.test/',
    'https://sitio.ejemplo.test/practica',
    'https://sitio.ejemplo.test?a=1',
    'sitio.ejemplo.test',
    'http://localhost:5173, https://sitio.ejemplo.test/',
  ])('rechaza ORIGENES_WEB con %s y dice cómo corregirlo', (origenes) => {
    expect(() => cargarConfiguracion({ ...base, ORIGENES_WEB: origenes })).toThrow(
      /ORIGENES_WEB: escriba cada origen completo, sin barra final, ruta ni comodines/,
    );
  });

  it('explica qué falta si no hay DATABASE_URL', () => {
    expect(() => cargarConfiguracion({})).toThrow(/DATABASE_URL/);
  });

  it('rechaza una URL que no es de PostgreSQL', () => {
    expect(() => cargarConfiguracion({ DATABASE_URL: 'mysql://x' })).toThrow(/PostgreSQL/);
  });

  describe('caso 160: el secreto de los códigos (RNF-06, ADR-0024)', () => {
    const SECRETO = 'x'.repeat(32);

    it('usa el valor recibido, también en producción', () => {
      for (const NODE_ENV of ['development', 'production']) {
        const config = cargarConfiguracion({ ...base, NODE_ENV, SECRETO_CODIGOS: SECRETO });
        expect(config.secretoCodigos).toBe(SECRETO);
      }
    });

    it('en producción es obligatorio y dice qué variable falta', () => {
      expect(() => cargarConfiguracion({ ...base, NODE_ENV: 'production' })).toThrow(
        /Falta SECRETO_CODIGOS/,
      );
    });

    it('en las pruebas usa el valor público de desarrollo, que también es válido', () => {
      expect(cargarConfiguracion({ ...base, NODE_ENV: 'test' }).secretoCodigos).toBe(
        SECRETO_DE_DESARROLLO,
      );
      expect(SECRETO_DE_DESARROLLO.length).toBeGreaterThanOrEqual(32);
    });

    it.each(['development', 'test', 'production'])(
      'en %s rechaza uno vacío o corto, sin mostrarlo',
      (NODE_ENV) => {
        for (const corto of ['', SECRETO.slice(1)]) {
          let mensaje = '';
          try {
            cargarConfiguracion({ ...base, NODE_ENV, SECRETO_CODIGOS: corto });
          } catch (error) {
            mensaje = String(error);
          }
          expect(mensaje).toContain('SECRETO_CODIGOS debe tener 32 caracteres como mínimo.');
          if (corto) expect(mensaje).not.toContain(corto);
        }
      },
    );
  });
});
