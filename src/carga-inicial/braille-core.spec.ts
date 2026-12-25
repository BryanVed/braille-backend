import { existsSync, writeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MODULOS } from './catalogo.js';

// El catálogo es una copia de braille-core (ADR-0006), que vive en el repositorio braille-frontend.
// Se leen tabla.ts, modulos.ts y celda.ts, sin index.ts, que también exporta código ajeno a los datos.
// Sin ese repositorio, la comparación se omite en local y falla en la CI o si se indicó una ruta.
interface Signo {
  id: string;
  mascara: number;
  nombre: string;
  figura?: string;
}
type Modulo = { numero: number; nombre: string } & (
  { tipo: 'cajetin'; puntos: number[] } | { tipo: 'nucleo'; bloques: Signo[][] }
);

const RUTA_INDICADA = process.env.RUTA_BRAILLE_FRONTEND;
const FUENTES = join(resolve(RUTA_INDICADA ?? '../braille-frontend'), 'packages/braille-core/src');
const omitir = !existsSync(FUENTES) && !process.env.CI && !RUTA_INDICADA;
// Vitest no muestra la consola de un archivo con todas sus pruebas omitidas: se escribe directo.
if (omitir) writeSync(2, `\nSin comparar con braille-core: no existe ${FUENTES}\n`);

const importar = <T>(archivo: string): Promise<T> =>
  import(/* @vite-ignore */ pathToFileURL(join(FUENTES, archivo)).href) as Promise<T>;

/** Una línea por signo: si algo difiere, el error muestra la letra. */
const linea = (codigo: string, bloque: number, orden: number, ...datos: unknown[]) =>
  [codigo, `bloque ${bloque + 1}`, `orden ${orden + 1}`, ...datos].join(' · ');

describe.skipIf(omitir)('El catálogo coincide con braille-core (RN-28, ADR-0006)', () => {
  it('en los módulos, su nombre, su orden y su tipo', async () => {
    const core = await importar<{ MODULOS: Modulo[] }>('modulos.ts');

    expect(MODULOS.map((m) => [m.codigo, m.orden, m.nombre, m.tipoModulo])).toEqual(
      core.MODULOS.map((m) => [`M${m.numero}`, m.numero, m.nombre, m.tipo.toUpperCase()]),
    );
  });

  it('en los puntos y las letras: bloque, orden, máscara, nombre y forma', async () => {
    const core = await importar<{ MODULOS: Modulo[] }>('modulos.ts');
    const { puntosAMascara } = await importar<{ puntosAMascara(p: number[]): number }>('celda.ts');

    const delCore = core.MODULOS.flatMap((m) =>
      m.tipo === 'cajetin'
        ? m.puntos.map((p, i) => linea(`M${m.numero}`, 0, i, `punto-${p}`, puntosAMascara([p])))
        : m.bloques.flatMap((bloque, b) =>
            bloque.map((s, i) =>
              linea(`M${m.numero}`, b, i, s.id, s.mascara, s.nombre, s.figura ?? 'sin forma'),
            ),
          ),
    );
    const delCatalogo = MODULOS.flatMap((m) =>
      m.bloques.flatMap((bloque, b) =>
        bloque.map((s, i) =>
          // braille-core no nombra los puntos: su nombre hablado sale del modelo relacional.
          s.tipo === 'PUNTO'
            ? linea(m.codigo, b, i, s.caracter, s.mascara)
            : linea(
                m.codigo,
                b,
                i,
                s.caracter,
                s.mascara,
                s.nombreHablado,
                s.descripcionForma ?? 'sin forma',
              ),
        ),
      ),
    );

    expect(delCore).toHaveLength(33);
    expect(delCatalogo).toEqual(delCore);
  });
});
