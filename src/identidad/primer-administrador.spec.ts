import { vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AUTORIZACION_DATOS } from './autorizacion-datos.js';
import { crearPrimerAdministrador, type Opciones } from './primer-administrador.js';
import { Cancelado } from './terminal.js';

// La conversación del comando, con una base simulada. La transacción y las carreras se prueban con
// PostgreSQL en `test/bd/primer-administrador.bd-spec.ts`.
const NOMBRE = 'Ana Ficticia';
const CORREO = 'ana@ejemplo.test';
const CLAVE = 'Braille-2026';
const DATOS = [NOMBRE, CORREO, CLAVE, CLAVE];
const DEFINITIVA = { version: 'v1', texto: 'Texto definitivo de prueba.', esFicticia: false };

/** Corre el comando con esas respuestas. Una respuesta `undefined` es Ctrl+C. */
async function correr(
  respuestas: (string | undefined)[],
  { fallo, ...opciones }: Partial<Opciones> & { interactiva?: boolean; fallo?: Error } = {},
) {
  const dicho: string[] = [];
  const preguntas: string[] = [];
  const ocultas: string[] = [];
  const responder = (anotar: string[]) => (pregunta: string) => {
    anotar.push(pregunta);
    const respuesta = respuestas.shift();
    return respuesta === undefined ? Promise.reject(new Cancelado()) : Promise.resolve(respuesta);
  };
  const consultar = vi.fn(() => Promise.resolve({ usuarios: [] }));
  const guardar = vi.fn(() => (fallo ? Promise.reject(fallo) : Promise.resolve(undefined)));
  const creada = await crearPrimerAdministrador({
    db: { rol: { findUnique: consultar }, $transaction: guardar } as unknown as PrismaService,
    terminal: {
      esInteractiva: opciones.interactiva ?? true,
      decir: (texto) => void dicho.push(texto),
      preguntar: responder(preguntas),
      preguntarSinMostrar: responder(ocultas),
    },
    ...opciones,
  });
  return { creada, dicho: dicho.join('\n'), preguntas, ocultas, consultar, guardar };
}

describe('Comando del primer administrador (RF-56, ADR-0021, sección 10)', () => {
  it('pide los datos, muestra la autorización con su versión y crea la cuenta', async () => {
    const r = await correr([...DATOS, 'acepto']);

    expect(r.creada).toBe(true);
    // Con otro aislamiento, la segunda ejecución no vería lo que confirmó la primera.
    const aislamiento = { isolationLevel: 'ReadCommitted' };
    expect(r.guardar.mock.calls).toEqual([[expect.any(Function), aislamiento]]);
    expect(r.dicho).toContain(AUTORIZACION_DATOS.texto);
    expect(r.dicho).toContain(`Versión: ${AUTORIZACION_DATOS.version}`);
    expect(r.dicho).toContain('no se verá ni se anunciará');
    expect(r.ocultas).toHaveLength(2);
    expect(r.preguntas).toHaveLength(3);
  });

  it('el texto de prueba y su versión dicen que son ficticios', () => {
    expect(AUTORIZACION_DATOS.esFicticia).toBe(true);
    expect(AUTORIZACION_DATOS.texto).toMatch(/^TEXTO FICTICIO/);
    expect(AUTORIZACION_DATOS.version).toMatch(/^ficticia/);
    expect(AUTORIZACION_DATOS.version.length).toBeLessThanOrEqual(20);
  });

  it.each([['no'], [''], ['acepto todo']])(
    'si responde «%s» a la autorización, no crea nada',
    async (respuesta) => {
      const r = await correr([...DATOS, respuesta]);

      expect(r.creada).toBe(false);
      expect(r.guardar).not.toHaveBeenCalled();
      expect(r.dicho).toContain('No se creó la cuenta');
    },
  );

  it('acepta «ACEPTO» con mayúsculas y espacios', async () => {
    expect((await correr([...DATOS, ' ACEPTO '])).creada).toBe(true);
  });

  it('se detiene si no hay una terminal', async () => {
    const r = await correr([...DATOS, 'acepto'], { interactiva: false });

    expect(r.creada).toBe(false);
    expect(r.dicho).toContain('terminal');
    expect(r.consultar).not.toHaveBeenCalled();
    expect(r.preguntas).toEqual([]);
  });

  it('en producción se niega con el texto ficticio y sigue con el definitivo', async () => {
    const ficticia = await correr([...DATOS, 'acepto'], { enProduccion: true });

    expect(ficticia.creada).toBe(false);
    expect(ficticia.dicho).toContain('ficticio');
    expect(ficticia.preguntas).toEqual([]);
    expect(ficticia.guardar).not.toHaveBeenCalled();

    const opciones = { enProduccion: true, autorizacion: DEFINITIVA };
    expect((await correr([...DATOS, 'acepto'], opciones)).creada).toBe(true);
  });

  it('repite solo el dato que está mal y dice qué corregir', async () => {
    const r = await correr([
      '  ',
      'a'.repeat(101),
      NOMBRE,
      'ana@',
      CORREO,
      'clave',
      CLAVE,
      CLAVE,
      'acepto',
    ]);

    expect(r.creada).toBe(true);
    expect(r.dicho).toContain('Escriba su nombre.');
    expect(r.dicho).toContain('Use 100 caracteres como máximo.');
    expect(r.dicho).toContain('Escriba el correo completo, como nombre@ejemplo.com.');
    expect(r.dicho).toContain('Use al menos 8 caracteres. Agregue una letra mayúscula.');
    expect(r.preguntas).toHaveLength(3 + 2 + 1);
    expect(r.ocultas).toHaveLength(3);
  });

  it('si las dos contraseñas no coinciden, las pide otra vez', async () => {
    const r = await correr([NOMBRE, CORREO, CLAVE, 'Otra-2026', CLAVE, CLAVE, 'acepto']);

    expect(r.creada).toBe(true);
    expect(r.dicho).toContain('Las dos contraseñas no coinciden.');
    expect(r.ocultas).toHaveLength(4);
  });

  it('las dos contraseñas coinciden aunque la tilde llegue separada en una', async () => {
    const respuestas = [NOMBRE, CORREO, 'Árbol-12', 'Árbol-12'.normalize('NFD'), 'acepto'];

    expect((await correr(respuestas)).creada).toBe(true);
  });

  it.each([0, 1, 2, 3, 4])('si se cancela en la pregunta %i, no crea nada', async (previas) => {
    const r = await correr(DATOS.slice(0, previas));

    expect(r.creada).toBe(false);
    expect(r.guardar).not.toHaveBeenCalled();
    expect(r.dicho).toContain('Se canceló. No se creó ninguna cuenta.');
  });

  it('nunca muestra la contraseña ni el detalle de un error de la base', async () => {
    const fallo = Object.assign(new Error(`falló con ${CORREO} y ${CLAVE}`), { code: 'P2000' });
    const respuestas = [NOMBRE, CORREO, 'clave-corta', CLAVE, 'Otra-2026', CLAVE, CLAVE, 'acepto'];
    const r = await correr(respuestas, { fallo });

    expect(r.creada).toBe(false);
    expect(r.dicho).toContain('No se creó la cuenta');
    expect(r.dicho).toContain('P2000');
    for (const dato of [CLAVE, 'clave-corta', 'Otra-2026', CORREO, 'argon2'])
      expect(r.dicho).not.toContain(dato);
  });
});
