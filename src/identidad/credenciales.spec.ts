import {
  coincide,
  crearHuella,
  faltasDeContrasena,
  faltasDeCorreo,
  HUELLA_DE_RELLENO,
  normalizarCorreo,
} from './credenciales.js';

const CORTA = 'Use al menos 8 caracteres.';
const LARGA = 'Use 128 caracteres como máximo.';
const SIN_MAYUSCULA = 'Agregue una letra mayúscula.';
const SIN_SIMBOLO =
  'Agregue un símbolo, como punto, guion o asterisco. Los espacios y las tildes no cuentan.';
const INVISIBLES = 'Quite las tabulaciones y los saltos de línea.';

/** La Ñ y la ú como letra más tilde, tal como las envían algunos equipos. */
const separada = (texto: string) => texto.normalize('NFD');

describe('Contraseña (RF-56, RNF-06)', () => {
  it.each([
    ['de 8 caracteres', 'Braille-'],
    ['de 128 caracteres', `B-${'a'.repeat(126)}`],
    ['con Ñ como única mayúscula', 'Ñandú-12'],
    ['con Á como única mayúscula', 'Árbol_99'],
    ['con un símbolo del español', '¿Quedó98'],
    ['con espacios, también al principio y al final', ' Clave segura.1 '],
    ['con un emoji como símbolo', 'Clave😀12'],
    ['con 128 emojis y letras, contados como caracteres', `B${'😀'.repeat(127)}`],
  ])('acepta una %s', (_caso, contrasena) => {
    expect(faltasDeContrasena(contrasena)).toEqual([]);
  });

  it.each([
    ['7 caracteres', 'Braill-', [CORTA]],
    ['129 caracteres', `B-${'a'.repeat(127)}`, [LARGA]],
    ['sin mayúscula', 'ñandú-12', [SIN_MAYUSCULA]],
    ['sin símbolo', 'Braille2026', [SIN_SIMBOLO]],
    ['el espacio como único símbolo', 'Clave segura 1', [SIN_SIMBOLO]],
    ['la Ñ y las tildes como únicos símbolos', 'Ñandúes1', [SIN_SIMBOLO]],
    ['la tilde separada como único símbolo', separada('Ñandúes1'), [SIN_SIMBOLO]],
    ['un carácter invisible como único símbolo', 'Braille\u200b2026', [SIN_SIMBOLO]],
    ['una tilde sobre una letra que no la lleva', 'Clavex\u030312', [SIN_SIMBOLO]],
    ['el braille vacío como único símbolo', 'Braille\u28002026', [SIN_SIMBOLO]],
    ['una tabulación', 'Clave\t-123', [INVISIBLES]],
    ['un separador de línea de Unicode', 'Clave\u2028-123', [INVISIBLES]],
    ['un separador de párrafo de Unicode', 'Clave\u2029-123', [INVISIBLES]],
    ['un salto de línea', 'Clave\n-123', [INVISIBLES]],
    ['vacía', '', [CORTA, SIN_MAYUSCULA, SIN_SIMBOLO]],
    ['varias faltas', 'clave', [CORTA, SIN_MAYUSCULA, SIN_SIMBOLO]],
  ])('rechaza %s y dice todo lo que falta', (_caso, contrasena, faltas) => {
    expect(faltasDeContrasena(contrasena)).toEqual(faltas);
  });

  it('la Ñ cuenta como un carácter, aunque llegue como N más tilde', () => {
    expect(faltasDeContrasena(separada('Ñandú-1'))).toEqual([CORTA]);
    expect(faltasDeContrasena(separada('Ñandú-12'))).toEqual([]);
  });

  it('guarda solo una huella Argon2id con los parámetros fijados, distinta cada vez', async () => {
    const [una, otra] = await Promise.all([
      crearHuella('Braille-2026'),
      crearHuella('Braille-2026'),
    ]);

    expect(una).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(una).not.toContain('Braille-2026');
    expect(una).not.toBe(otra);
  });

  it('la huella de relleno tiene el mismo formato y los mismos parámetros que las reales', async () => {
    const forma = (huella: string) =>
      huella.split('$').map((parte, i) => (i > 3 ? parte.length : parte));

    expect(forma(HUELLA_DE_RELLENO)).toEqual(forma(await crearHuella('Braille-2026')));
  });

  it('coincide solo con la misma contraseña', async () => {
    const huella = await crearHuella('Ñandú-12');

    expect(await coincide(huella, 'Ñandú-12')).toBe(true);
    expect(await coincide(huella, separada('Ñandú-12'))).toBe(true);
    expect(await coincide(huella, 'ñandú-12')).toBe(false);
    expect(await coincide(huella, 'Ñandú-12 ')).toBe(false);
  });
});

describe('Correo (RF-56)', () => {
  it('se compara sin espacios alrededor y en minúscula', () => {
    expect(normalizarCorreo('  Ana@Ejemplo.TEST ')).toBe('ana@ejemplo.test');
  });

  it.each([
    ['uno válido', 'ana@ejemplo.test', []],
    ['uno de 254 caracteres', `${'a'.repeat(241)}@ejemplo.test`, []],
    ['vacío', '', ['Escriba su correo.']],
    ['sin dominio', 'ana@', ['Escriba el correo completo, como nombre@ejemplo.com.']],
    ['sin arroba', 'ana', ['Escriba el correo completo, como nombre@ejemplo.com.']],
    ['de 255', `${'a'.repeat(242)}@ejemplo.test`, ['Use 254 caracteres como máximo.']],
  ])('%s', (_caso, correo, faltas) => {
    expect(faltasDeCorreo(correo)).toEqual(faltas);
  });
});
