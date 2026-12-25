import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import ts from 'typescript';
import { Prisma } from './generated/prisma/client.js';

// ADR-0022, sección 5. No detecta relaciones de Prisma (`include`, `select`, escrituras anidadas), SQL
// directo, rutas calculadas ni modelos con un nombre calculado: eso se revisa en cada PR.

/** Módulos de dominio con sus tablas. Cada uno solo puede usar los anteriores. */
const DOMINIO: Record<string, string[]> = {
  identidad: [
    'Usuario',
    'Rol',
    'UsuarioRol',
    'SolicitudRol',
    'TokenRecuperacion',
    'SesionAcceso',
    'PreferenciaEstudiante',
    'RegistroAutorizacion',
    'ParticipacionInvestigacion',
    'SolicitudSupresion',
  ],
  contenidos: ['Metodologia', 'Modulo', 'SimboloBraille', 'ModuloSimbolo'],
  grupos: ['Grupo', 'MiembroGrupo', 'AsignacionModulo', 'VinculoTutorEstudiante'],
  progreso: [
    'HabilitacionInvestigacionAutonoma',
    'SesionPractica',
    'RepeticionSesion',
    'ProgresoModulo',
    'ProgresoSignoModulo',
    'Intento',
  ],
  reportes: [],
};
const ORDEN = Object.keys(DOMINIO);
const INFRAESTRUCTURA = ['config', 'prisma', 'comun', 'salud'];
/** Comando que corre fuera de la API y puede escribir en varias tablas. */
const CARGA = 'carga-inicial';

/** Archivos de `src/` por su ruta, con `/`. */
type Codigo = Record<string, string>;

function faltas(codigo: Codigo): string[] {
  return Object.entries(codigo).flatMap(([ruta, texto]) => {
    const carpeta = carpetaDe(ruta);
    if (carpeta && ![...ORDEN, ...INFRAESTRUCTURA, CARGA].includes(carpeta))
      return [`${ruta}: regla 5, no conozco la carpeta «${carpeta}»`];
    const arbol = ts.createSourceFile(ruta, texto, ts.ScriptTarget.Latest, true);
    return [
      ...faltasDeImportacion(ruta, texto),
      ...(reexportaInternos(ruta, arbol)
        ? ['regla 2, un archivo público solo reexporta tipos']
        : []),
      ...tablasAjenas(carpeta, arbol).map(
        (tabla) => `regla 3, la tabla de «${tabla}» es de otro módulo`,
      ),
      ...(usaForwardRef(arbol) ? ['regla 4, no se usa forwardRef'] : []),
    ].map((falta) => `${ruta}: ${falta}`);
  });
}

/** Primera carpeta de la ruta. Los archivos sueltos de `src/` no tienen. */
const carpetaDe = (ruta: string): string | undefined =>
  ruta.includes('/') ? ruta.split('/')[0] : undefined;

/** Reglas 1 y 2. */
function faltasDeImportacion(ruta: string, texto: string): string[] {
  const origen = carpetaDe(ruta);
  return ts.preProcessFile(texto).importedFiles.flatMap(({ fileName }) => {
    if (!fileName.startsWith('.')) return [];
    // Como ruta absoluta, `../../src/progreso` y `../progreso` son la misma.
    const absoluta = posix.resolve('/src', posix.dirname(ruta), fileName);
    const importado = posix.relative('/src', absoluta).replace(/\.js$/, '.ts');
    const destino = carpetaDe(importado) ?? '';
    if (!ORDEN.includes(destino) || destino === origen) return [];
    const adelantado =
      ORDEN.includes(origen ?? '') && ORDEN.indexOf(destino) > ORDEN.indexOf(origen!);
    if (adelantado || INFRAESTRUCTURA.includes(origen ?? ''))
      return [`regla 1, «${origen}» no puede usar «${destino}»`];
    return esPublico(importado) ? [] : [`regla 2, «${importado}» es interno de su módulo`];
  });
}

/** Lo que un módulo ofrece a los demás: su módulo de Nest y su servicio. */
const esPublico = (ruta: string): boolean =>
  ORDEN.some((m) => [`${m}/${m}.module.ts`, `${m}/${m}.service.ts`].includes(ruta));

/** Regla 2: sin esto, un archivo público podría dejar a la vista una clase interna. */
function reexportaInternos(ruta: string, arbol: ts.SourceFile): boolean {
  if (!esPublico(ruta)) return false;
  return arbol.statements.some((nodo) => {
    if (!ts.isExportDeclaration(nodo) || nodo.isTypeOnly) return false;
    const { exportClause: lista } = nodo;
    return !lista || !ts.isNamedExports(lista) || lista.elements.some((e) => !e.isTypeOnly);
  });
}

const TIPO_DE_CLIENTE = /\b(PrismaService|PrismaClient|TransactionClient)\b/;
const OPERACION =
  /^(find(Unique|First)(OrThrow)?|findMany|(create|update)Many(AndReturn)?|deleteMany|create|update|delete|upsert|count|aggregate|groupBy)$/;

/** Regla 3: modelos de Prisma de otro módulo, por el nombre del cliente o por la operación. */
function tablasAjenas(carpeta: string | undefined, arbol: ts.SourceFile): string[] {
  if (carpeta === CARGA) return [];
  const propias = DOMINIO[carpeta ?? ''] ?? [];
  const ajenas = Object.values(DOMINIO)
    .flat()
    .filter((tabla) => !propias.includes(tabla))
    .map((tabla) => tabla.charAt(0).toLowerCase() + tabla.slice(1));
  const clientes = clientesDePrisma(arbol);

  const usadas = nodosDe(arbol).flatMap((nodo) => {
    if (ts.isPropertyAccessExpression(nodo) || ts.isElementAccessExpression(nodo)) {
      const modelo = nombreDelAcceso(nodo);
      const opera =
        ts.isPropertyAccessExpression(nodo.parent) && OPERACION.test(nodo.parent.name.text);
      return opera || esCliente(clientes, nodo.expression) ? [modelo] : [];
    }
    if (ts.isVariableDeclaration(nodo) || ts.isParameter(nodo)) {
      const deCliente = nodo.initializer && esCliente(clientes, nodo.initializer);
      return deCliente || declaraCliente(nodo) ? desestructurados(nodo.name) : [];
    }
    return [];
  });
  return usadas.filter((modelo) => ajenas.includes(modelo));
}

const declaraCliente = (nodo: { type?: ts.TypeNode }): boolean =>
  TIPO_DE_CLIENTE.test(nodo.type?.getText() ?? '');

/** `tx`, `prisma` o `this.prisma`. */
const esCliente = (clientes: Set<string>, nodo: ts.Expression): boolean =>
  clientes.has(ts.isPropertyAccessExpression(nodo) ? nodo.name.text : nodo.getText());

function clientesDePrisma(arbol: ts.SourceFile): Set<string> {
  const clientes = new Set(['prisma', 'tx']);
  for (const nodo of nodosDe(arbol)) {
    if (
      (ts.isParameter(nodo) || ts.isVariableDeclaration(nodo) || ts.isPropertyDeclaration(nodo)) &&
      declaraCliente(nodo)
    )
      clientes.add(nodo.name.getText());
    // Un alias se declara después del cliente, así que basta recorrer el archivo en orden.
    if (ts.isVariableDeclaration(nodo) && nodo.initializer && esCliente(clientes, nodo.initializer))
      clientes.add(nodo.name.getText());
    if (
      ts.isCallExpression(nodo) &&
      ts.isPropertyAccessExpression(nodo.expression) &&
      nodo.expression.name.text === '$transaction'
    ) {
      const [trabajo] = nodo.arguments;
      if (trabajo && ts.isFunctionLike(trabajo) && trabajo.parameters[0])
        clientes.add(trabajo.parameters[0].name.getText());
    }
  }
  return clientes;
}

function nombreDelAcceso(nodo: ts.PropertyAccessExpression | ts.ElementAccessExpression): string {
  if (ts.isPropertyAccessExpression(nodo)) return nodo.name.text;
  return ts.isStringLiteralLike(nodo.argumentExpression) ? nodo.argumentExpression.text : '';
}

/** El nombre antes del alias, también si va entre comillas. */
function nombreOriginal(nodo: ts.ImportSpecifier | ts.ExportSpecifier | ts.BindingElement): string {
  const nombre = nodo.propertyName ?? nodo.name;
  return ts.isIdentifier(nombre) || ts.isStringLiteral(nombre) ? nombre.text : '';
}

const desestructurados = (nombre: ts.BindingName): string[] =>
  ts.isObjectBindingPattern(nombre) ? nombre.elements.map(nombreOriginal) : [];

/** Regla 4: importado, con o sin alias, o tomado del paquete completo. */
function usaForwardRef(arbol: ts.SourceFile): boolean {
  return nodosDe(arbol).some((nodo) => {
    if (ts.isImportSpecifier(nodo) || ts.isExportSpecifier(nodo) || ts.isBindingElement(nodo))
      return nombreOriginal(nodo) === 'forwardRef';
    const accede = ts.isPropertyAccessExpression(nodo) || ts.isElementAccessExpression(nodo);
    return accede && nombreDelAcceso(nodo) === 'forwardRef';
  });
}

function nodosDe(raiz: ts.Node): ts.Node[] {
  const nodos: ts.Node[] = [];
  const recorrer = (nodo: ts.Node): void => {
    nodos.push(nodo);
    nodo.forEachChild(recorrer);
  };
  recorrer(raiz);
  return nodos;
}

function leerCodigo(): Codigo {
  const raiz = import.meta.dirname;
  const rutas = readdirSync(raiz, { recursive: true, encoding: 'utf8' })
    .map((ruta) => ruta.replaceAll('\\', '/'))
    .filter((ruta) => ruta.endsWith('.ts') && !ruta.startsWith('generated/'));
  return Object.fromEntries(rutas.map((ruta) => [ruta, readFileSync(join(raiz, ruta), 'utf8')]));
}

describe('Dependencias entre módulos (ADR-0022)', () => {
  it('el código de src/ cumple las cinco reglas', () => {
    expect(faltas(leerCodigo())).toEqual([]);
  });

  it('cada tabla tiene un solo módulo dueño', () => {
    expect(Object.values(DOMINIO).flat().sort()).toEqual(Object.keys(Prisma.ModelName).sort());
  });

  const servicio = 'grupos/grupos.service.ts';

  it.each([
    [
      'importa un módulo que está a su derecha',
      { 'identidad/a.ts': "import { X } from '../grupos/grupos.service.js';" },
      ['identidad/a.ts: regla 1, «identidad» no puede usar «grupos»'],
    ],
    [
      'reexporta o importa de forma dinámica uno que está a su derecha',
      {
        'identidad/a.ts': "export * from '../progreso/progreso.service.js';",
        'identidad/b/c.ts': "const x = import('../../reportes/reportes.module.js');",
      },
      [
        'identidad/a.ts: regla 1, «identidad» no puede usar «progreso»',
        'identidad/b/c.ts: regla 1, «identidad» no puede usar «reportes»',
      ],
    ],
    [
      'llega a un módulo que está a su derecha saliendo de src/',
      { 'grupos/a.ts': "import { X } from '../../src/progreso/progreso.module.js';" },
      ['grupos/a.ts: regla 1, «grupos» no puede usar «progreso»'],
    ],
    [
      'la infraestructura importa un módulo de dominio',
      { 'comun/a.ts': "import type { X } from '../identidad/identidad.service.js';" },
      ['comun/a.ts: regla 1, «comun» no puede usar «identidad»'],
    ],
    [
      'importa un archivo interno de otro módulo',
      { [servicio]: "import type { X } from '../identidad/sesiones.service.js';" },
      [`${servicio}: regla 2, «identidad/sesiones.service.ts» es interno de su módulo`],
    ],
    [
      'el servicio público reexporta algo interno de su módulo',
      {
        'identidad/identidad.service.ts':
          "export { SesionesService } from './sesiones.service.js';",
        'grupos/grupos.module.ts': `
          import { Interno } from './interno.js';
          export { Interno };`,
      },
      [
        'identidad/identidad.service.ts: regla 2, un archivo público solo reexporta tipos',
        'grupos/grupos.module.ts: regla 2, un archivo público solo reexporta tipos',
      ],
    ],
    [
      'usa una tabla ajena en PrismaService',
      { [servicio]: 'class A { constructor(prisma: P) {} b() { return this.prisma.usuario; } }' },
      [`${servicio}: regla 3, la tabla de «usuario» es de otro módulo`],
    ],
    [
      'usa una tabla ajena en el cliente de una transacción',
      { [servicio]: 'const a = (tx: T) => tx.usuario.findMany();' },
      [`${servicio}: regla 3, la tabla de «usuario» es de otro módulo`],
    ],
    [
      'usa una tabla ajena con otro nombre de cliente, corchetes o desestructuración',
      {
        [servicio]: `
          const a = (cliente: Prisma.TransactionClient) => cliente['rol'];
          const b = (db: X) => db.$transaction((t) => t.intento.count());
          const c = (tx: T) => { const { modulo, grupo } = tx; };
          const d = (otro: X) => otro.usuarioRol.deleteMany();
          const e = ({ sesionAcceso }: Prisma.TransactionClient) => sesionAcceso;`,
      },
      [
        `${servicio}: regla 3, la tabla de «rol» es de otro módulo`,
        `${servicio}: regla 3, la tabla de «intento» es de otro módulo`,
        `${servicio}: regla 3, la tabla de «modulo» es de otro módulo`,
        `${servicio}: regla 3, la tabla de «usuarioRol» es de otro módulo`,
        `${servicio}: regla 3, la tabla de «sesionAcceso» es de otro módulo`,
      ],
    ],
    [
      'usa una tabla ajena con un alias del cliente o entre comillas',
      {
        [servicio]: `
          const a = (tx: T) => { const db = tx; const otro = db; const { usuario } = otro; };
          const b = (tx: T) => { const { 'rol': roles } = tx; };`,
      },
      [
        `${servicio}: regla 3, la tabla de «usuario» es de otro módulo`,
        `${servicio}: regla 3, la tabla de «rol» es de otro módulo`,
      ],
    ],
    [
      'la infraestructura usa una tabla',
      { 'salud/a.ts': 'const a = (prisma: P) => prisma.usuario.count();' },
      ['salud/a.ts: regla 3, la tabla de «usuario» es de otro módulo'],
    ],
    [
      'importa forwardRef',
      { 'identidad/a.ts': "import { forwardRef } from '@nestjs/common';" },
      ['identidad/a.ts: regla 4, no se usa forwardRef'],
    ],
    [
      'importa forwardRef con otro nombre',
      { 'identidad/a.ts': "import { forwardRef as despues } from '@nestjs/common';" },
      ['identidad/a.ts: regla 4, no se usa forwardRef'],
    ],
    [
      'importa forwardRef entre comillas',
      { 'identidad/a.ts': "import { 'forwardRef' as despues } from '@nestjs/common';" },
      ['identidad/a.ts: regla 4, no se usa forwardRef'],
    ],
    [
      'usa forwardRef desde el paquete completo',
      { 'identidad/a.ts': "import * as nest from '@nestjs/common'; nest['forwardRef'](() => X);" },
      ['identidad/a.ts: regla 4, no se usa forwardRef'],
    ],
    [
      'hay una carpeta sin lugar en el orden',
      { 'notificaciones/a.ts': '' },
      ['notificaciones/a.ts: regla 5, no conozco la carpeta «notificaciones»'],
    ],
  ] satisfies [string, Codigo, string[]][])('falla si %s', (_caso, codigo, esperadas) => {
    expect(faltas(codigo)).toEqual(esperadas);
  });

  it('acepta lo que el ADR permite', () => {
    const permitido: Codigo = {
      'app.module.ts': "import { IdentidadModule } from './identidad/identidad.module.js';",
      [servicio]: `
        import { IdentidadModule } from '../identidad/identidad.module.js';
        import type { Cuenta } from '../identidad/identidad.service.js';
        import { PrismaService } from '../prisma/prisma.service.js';
        const a = (tx: T) => tx.grupo.findMany();
        const b = (vinculo: V) => vinculo.usuario.nombre;`,
      'identidad/identidad.service.ts': `
        export type { Rol } from './roles.js';
        export { type Cuenta } from './cuentas.js';
        const forwardRef = 1;`,
      'carga-inicial/a.ts': 'const a = (tx: T) => [tx.rol.count(), tx.modulo.count()];',
    };
    expect(faltas(permitido)).toEqual([]);
  });
});
