import { PassThrough } from 'node:stream';
import { setTimeout as esperar } from 'node:timers/promises';
import { vi } from 'vitest';
import { Cancelado, Terminal } from './terminal.js';

/** Una terminal de mentira: se escribe en `teclado` y `pantalla` guarda todo lo que sale. */
function abrir({ entradaTty = true, salidaTty = true } = {}) {
  const teclado = Object.assign(new PassThrough(), { isTTY: entradaTty, setRawMode: () => {} });
  const salida = Object.assign(new PassThrough({ encoding: 'utf8' }), { isTTY: salidaTty });
  let pantalla = '';
  salida.on('data', (texto: string) => (pantalla += texto));
  const terminal = new Terminal(
    teclado as unknown as NodeJS.ReadStream,
    salida as unknown as NodeJS.WriteStream,
  );
  return { teclado, terminal, pantalla: () => pantalla };
}

const VARIAS =
  'Llegó más de una línea y no se usó ninguna. Escriba o pegue solo el dato que se pide.';

describe('Terminal del comando (ADR-0021, sección 10)', () => {
  // Con `dumb`, readline no interpreta la tecla de borrar.
  beforeEach(() => void vi.stubEnv('TERM', 'xterm'));
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it.each([
    [true, true, true],
    [false, true, false],
    [true, false, false],
  ])('entrada %s y salida %s: interactiva %s', (entradaTty, salidaTty, esperado) => {
    expect(abrir({ entradaTty, salidaTty }).terminal.esInteractiva).toBe(esperado);
  });

  it('muestra lo que se escribe en una pregunta normal', async () => {
    const { teclado, terminal, pantalla } = abrir();
    const respuesta = terminal.preguntar('Nombre: ');
    teclado.write('Ana\r');

    expect(await respuesta).toBe('Ana');
    expect(pantalla()).toContain('Nombre: ');
    expect(pantalla()).toContain('Ana');
  });

  it.each([
    ['escrita', ['Ñ', 'a', 'n', 'd', 'ú', '-', '1', '2', '\r'], 'Ñandú-12'],
    ['pegada', ['Clave segura.1\r'], 'Clave segura.1'],
    ['pegada con el salto de Windows', ['Clave-123\r\n'], 'Clave-123'],
    ['corregida con la tecla de borrar', ['Clavex', '\x7f', '-123\r'], 'Clave-123'],
  ])('una contraseña %s no aparece en la pantalla', async (_caso, teclas, esperada) => {
    const { teclado, terminal, pantalla } = abrir();
    const respuesta = terminal.preguntarSinMostrar('Contraseña: ');
    for (const tecla of teclas) teclado.write(tecla);

    expect(await respuesta).toBe(esperada);
    await new Promise(setImmediate);
    expect(pantalla()).toBe('Contraseña: \n');
  });

  it.each([
    ['en un bloque', ['Clave-123\rresto-Oculto\r']],
    ['por partes', ['Clave-123\r', 'resto-', 'Oculto\r']],
    ['sin salto al final', ['Clave-123\r', 'resto-Oculto']],
  ])('no usa ni muestra varias líneas pegadas %s, y pregunta otra vez', async (_caso, partes) => {
    for (const tipo of ['preguntar', 'preguntarSinMostrar'] as const) {
      const { teclado, terminal, pantalla } = abrir();
      const respuesta = terminal[tipo]('Dato: ');
      for (const parte of partes) {
        teclado.write(parte);
        await esperar(20);
      }
      await vi.waitFor(() => expect(pantalla()).toContain(VARIAS));
      teclado.write('Bueno-1\r');

      expect(await respuesta).toBe('Bueno-1');
      expect(pantalla()).not.toContain('Oculto');
      expect(pantalla().split('Dato: ').length).toBeGreaterThan(2);
    }
  });

  it('espera a que termine de llegar lo pegado, aunque tarde', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { teclado, terminal, pantalla } = abrir();
    const respuesta = terminal.preguntarSinMostrar('Contraseña: ');
    for (const parte of ['Clave-123\r', 'uno-', 'dos-', 'tres']) {
      teclado.write(parte);
      await new Promise(setImmediate);
      vi.advanceTimersByTime(60);
    }
    expect(pantalla()).not.toContain(VARIAS);

    vi.advanceTimersByTime(60);
    await new Promise(setImmediate);
    expect(pantalla()).toContain(VARIAS);
    teclado.write('Bueno-1\r');
    await new Promise(setImmediate);
    vi.advanceTimersByTime(100);
    expect(await respuesta).toBe('Bueno-1');
  });

  it('al responder, deja de escuchar el teclado', async () => {
    const { teclado, terminal } = abrir();
    const respuesta = terminal.preguntar('Nombre: ');
    teclado.write('Ana\r');
    await respuesta;

    expect(teclado.listenerCount('keypress')).toBe(0);
  });

  it('la flecha hacia arriba no recupera la contraseña en la pregunta siguiente', async () => {
    const { teclado, terminal, pantalla } = abrir();
    const oculta = terminal.preguntarSinMostrar('Contraseña: ');
    teclado.write('Clave-123\r');
    await oculta;
    const siguiente = terminal.preguntar('Nombre: ');
    teclado.write('\x1b[A');
    teclado.write('\r');

    expect(await siguiente).toBe('');
    expect(pantalla()).not.toContain('Clave-123');
  });

  it.each([
    ['Ctrl+C', '\x03'],
    ['Ctrl+D con la línea vacía', '\x04'],
  ])('%s cancela en los dos tipos de pregunta', async (_tecla, codigo) => {
    for (const tipo of ['preguntar', 'preguntarSinMostrar'] as const) {
      const { teclado, terminal, pantalla } = abrir();
      const respuesta = terminal[tipo]('Dato: ');
      teclado.write(codigo);

      await expect(respuesta).rejects.toBeInstanceOf(Cancelado);
      // Lo siguiente se lee en otra línea.
      expect(pantalla()).toMatch(/Dato: [^\n]*\n$/);
    }
  });
});
