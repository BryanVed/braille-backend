import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

/** La persona pulsó Ctrl+C, o Ctrl+D sin haber escrito nada. */
export class Cancelado extends Error {}

/** Lo que llega antes de este tiempo, después de Intro, es parte de lo mismo que se pegó. */
const SILENCIO = 100;

/** Preguntas de un comando en la consola. */
export class Terminal {
  constructor(
    private readonly entrada: NodeJS.ReadStream = process.stdin,
    private readonly salida: NodeJS.WriteStream = process.stdout,
  ) {}

  get esInteractiva(): boolean {
    return Boolean(this.entrada.isTTY && this.salida.isTTY);
  }

  decir(texto: string): void {
    this.salida.write(`${texto}\n`);
  }

  preguntar(pregunta: string): Promise<string> {
    return this.pedir(async () => {
      try {
        return await this.leerLinea(pregunta, true);
      } catch (error) {
        // Al cancelar, el cursor queda en la línea de la pregunta.
        this.salida.write('\n');
        throw error;
      }
    });
  }

  /** Lo que se escribe no aparece en la pantalla. */
  preguntarSinMostrar(pregunta: string): Promise<string> {
    return this.pedir(async () => {
      this.salida.write(pregunta);
      try {
        return await this.leerLinea('', false);
      } finally {
        this.salida.write('\n');
      }
    });
  }

  /** Pregunta otra vez si llegó más de una línea: usar solo la primera cortaría lo que se pegó. */
  private async pedir(leer: () => Promise<string | undefined>): Promise<string> {
    for (;;) {
      const linea = await leer();
      if (linea !== undefined) return linea;
      this.decir(
        'Llegó más de una línea y no se usó ninguna. Escriba o pegue solo el dato que se pide.',
      );
    }
  }

  /** La línea escrita, o nada si llegó algo más después de ella. */
  private async leerLinea(pregunta: string, mostrar: boolean): Promise<string | undefined> {
    let seMuestra = mostrar;
    const pantalla = new Writable({
      write: (texto: Buffer, _codigo, listo) => {
        if (seMuestra) this.salida.write(texto);
        listo();
      },
    });
    // `terminal: true` quita el eco de la consola: solo se ve lo que pasa por `pantalla`.
    const lector = createInterface({
      input: this.entrada,
      output: Object.assign(pantalla, { columns: this.salida.columns }),
      terminal: true,
      historySize: 0,
    });
    let alPulsar = (_texto?: string): void => {};
    const pulsar = (texto?: string) => alPulsar(texto);
    this.entrada.on('keypress', pulsar);
    try {
      return await new Promise((responder, rechazar) => {
        const cancelar = () => rechazar(new Cancelado());
        lector.once('SIGINT', cancelar).once('close', cancelar);
        lector.question(pregunta, (linea) => {
          // Desde aquí nada se muestra: lo que siga puede ser el resto de una contraseña.
          seMuestra = false;
          let sobra = false;
          const espera = setTimeout(() => responder(sobra ? undefined : linea), SILENCIO);
          alPulsar = (texto = '') => {
            if (/^[\r\n]*$/.test(texto)) return;
            sobra = true;
            espera.refresh();
          };
        });
      });
    } finally {
      this.entrada.off('keypress', pulsar);
      lector.close();
    }
  }
}
