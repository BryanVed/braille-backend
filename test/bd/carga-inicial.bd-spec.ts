import {
  cargarCatalogo,
  cargarDatosIniciales,
} from '../../src/carga-inicial/cargar-datos-iniciales.js';
import type { Prisma, PrismaClient } from '../../src/generated/prisma/client.js';
import { conectar, ejecutar, insertar, mensajeDeLaBase, sinGuardar } from './soporte/casos.js';
import {
  AHORA,
  ESTUDIANTE,
  grupo,
  GRUPO,
  id,
  intento,
  metodologia,
  moduloPropio,
  MODULO_PROPIO,
  PERSONAS,
  sesion,
} from './soporte/datos.js';

type Tx = Prisma.TransactionClient;

// Todo se revierte, para que las demás pruebas encuentren el catálogo vacío. `Metodologia` y `Usuario`
// conservan filas de las pruebas de RN-46: aquí se miran la predeterminada y los cambios, no los totales.
// Cada carga hace unas 70 consultas y algunas pruebas cargan dos veces: 5 s no alcanzan en un equipo
// ocupado.
describe('Carga inicial (RF-08, RF-29, RN-28)', { timeout: 30_000 }, () => {
  const db = conectar();
  afterAll(() => db.$disconnect());

  const catalogo = async (tx: Tx) => ({
    roles: await tx.rol.findMany({ orderBy: { id: 'asc' } }),
    predeterminadas: await tx.metodologia.findMany({ where: { esPredeterminada: true } }),
    modulos: await tx.modulo.findMany({ orderBy: { orden: 'asc' } }),
    simbolos: await tx.simboloBraille.findMany({ orderBy: { caracter: 'asc' } }),
    relaciones: await tx.moduloSimbolo.findMany({
      orderBy: [{ moduloId: 'asc' }, { bloque: 'asc' }, { orden: 'asc' }],
    }),
  });

  const signosDe = async (tx: Tx, codigo: string) => {
    const filas = await tx.moduloSimbolo.findMany({
      where: { modulo: { codigo } },
      include: { simbolo: true },
      orderBy: [{ bloque: 'asc' }, { orden: 'asc' }],
    });
    return filas.map((f) => `${f.bloque}.${f.orden} ${f.simbolo.caracter} ${f.simbolo.mascara}`);
  };

  const personas = async (tx: Tx) => ({
    usuarios: await tx.usuario.findMany({ orderBy: { id: 'asc' } }),
    roles: await tx.usuarioRol.findMany(),
    grupos: await tx.grupo.findMany(),
    sesiones: await tx.sesionPractica.findMany({ orderBy: { id: 'asc' } }),
    progresos: await tx.progresoModulo.findMany(),
    signos: await tx.progresoSignoModulo.findMany(),
    intentos: await tx.intento.findMany(),
  });

  const idDe = async (tx: Tx, caracter: string) =>
    (await tx.simboloBraille.findUniqueOrThrow({ where: { caracter } })).id;

  it('llena un catálogo vacío con los roles, la metodología, los módulos y los signos', async () => {
    await sinGuardar(db, async (tx) => {
      await cargarCatalogo(tx);

      const { roles, predeterminadas, modulos, simbolos, relaciones } = await catalogo(tx);
      expect(roles).toEqual([
        { id: 1, nombre: 'estudiante' },
        { id: 2, nombre: 'tutor' },
        { id: 3, nombre: 'administrador' },
      ]);
      expect(predeterminadas).toMatchObject([{ nombre: 'Series', descripcion: null }]);
      expect(modulos.map((m) => [m.codigo, m.orden, m.tipoModulo, m.esPredefinido])).toEqual([
        ['M0', 0, 'CAJETIN', true],
        ['M1', 1, 'NUCLEO', true],
        ['M2', 2, 'NUCLEO', true],
        ['M3', 3, 'NUCLEO', true],
      ]);
      expect(modulos.every((m) => m.metodologiaId === predeterminadas[0]?.id)).toBe(true);
      expect(simbolos.filter((s) => s.tipo === 'PUNTO')).toHaveLength(6);
      expect(simbolos.filter((s) => s.tipo === 'LETRA_NUCLEO')).toHaveLength(27);
      expect(simbolos).toHaveLength(33);
      expect(relaciones).toHaveLength(33);
      const seguidos = (signos: [string, number][]) =>
        signos.map(([caracter, mascara], i) => `1.${i + 1} ${caracter} ${mascara}`);
      expect(await signosDe(tx, 'M0')).toEqual(
        seguidos([
          ['punto-1', 1],
          ['punto-2', 2],
          ['punto-3', 4],
          ['punto-4', 8],
          ['punto-5', 16],
          ['punto-6', 32],
        ]),
      );
      expect(await signosDe(tx, 'M1')).toEqual(
        seguidos([
          ['a', 1],
          ['b', 3],
          ['c', 9],
          ['d', 25],
          ['e', 17],
          ['f', 11],
          ['g', 27],
          ['h', 19],
          ['i', 10],
          ['j', 26],
        ]),
      );
      expect(await signosDe(tx, 'M2')).toEqual(
        seguidos([
          ['k', 5],
          ['l', 7],
          ['m', 13],
          ['n', 29],
          ['o', 21],
          ['p', 15],
          ['q', 31],
          ['r', 23],
          ['s', 14],
          ['t', 30],
        ]),
      );
      expect(await signosDe(tx, 'M3')).toEqual([
        '1.1 u 37',
        '1.2 v 39',
        '1.3 x 45',
        '1.4 y 61',
        '1.5 z 53',
        '2.1 ñ 59',
        '2.2 w 58',
      ]);
    });
  });

  it('al repetirse no duplica nada y conserva los identificadores', async () => {
    await sinGuardar(db, async (tx) => {
      await cargarCatalogo(tx);
      const primera = await catalogo(tx);
      await cargarCatalogo(tx);

      expect(primera.simbolos).toHaveLength(33);
      expect(await catalogo(tx)).toEqual(primera);
    });
  });

  it('no crea usuarios ni asigna roles', async () => {
    await sinGuardar(db, async (tx) => {
      const antes = await personas(tx);
      await cargarCatalogo(tx);

      expect(await tx.rol.count()).toBe(3);
      expect(await personas(tx)).toEqual(antes);
    });
  });

  it('al repetirse no toca las cuentas, las sesiones, el progreso ni los intentos', async () => {
    await sinGuardar(db, async (tx) => {
      await cargarCatalogo(tx);
      const { id: series } = await tx.metodologia.findUniqueOrThrow({
        where: { nombre: 'Series' },
      });
      const { id: m1 } = await tx.modulo.findUniqueOrThrow({ where: { codigo: 'M1' } });
      const d = await idDe(tx, 'd');
      await ejecutar(tx, [
        ...PERSONAS,
        insertar('UsuarioRol', { usuario_id: ESTUDIANTE, rol_id: 1, fecha_asignacion: AHORA }),
        grupo({ id: GRUPO, metodologia_id: series }),
        sesion({ id: id(1), metodologia_id: series }),
        intento({ modulo_id: m1, simbolo_esperado_id: d }),
        insertar('ProgresoModulo', {
          usuario_id: ESTUDIANTE,
          modulo_id: m1,
          fase: 'lectura',
          estado: 'en_curso',
          fecha_inicio: AHORA,
        }),
        insertar('ProgresoSignoModulo', {
          usuario_id: ESTUDIANTE,
          modulo_id: m1,
          simbolo_id: d,
          actualizado_en: AHORA,
        }),
      ]);
      const antes = await personas(tx);
      await cargarCatalogo(tx);

      expect(antes.intentos).toHaveLength(1);
      expect(await personas(tx)).toEqual(antes);
    });
  });

  it('al repetirse no toca los módulos propios de un tutor', async () => {
    await sinGuardar(db, async (tx) => {
      await cargarCatalogo(tx);
      const enPropio = (simbolo_id: string, orden: number) =>
        insertar('ModuloSimbolo', { modulo_id: MODULO_PROPIO, simbolo_id, orden });
      await ejecutar(tx, [
        ...PERSONAS,
        moduloPropio({ id: MODULO_PROPIO, nombre: 'Codos' }),
        enPropio(await idDe(tx, 'f'), 1),
        enPropio(await idDe(tx, 'd'), 2),
      ]);
      const propio = () =>
        tx.modulo.findUniqueOrThrow({
          where: { id: MODULO_PROPIO },
          include: { simbolos: { orderBy: { orden: 'asc' } } },
        });
      const antes = await propio();
      await cargarCatalogo(tx);

      expect(antes.simbolos).toHaveLength(2);
      expect(await propio()).toEqual(antes);
    });
  });

  it('corrige un nombre que cambió, con el mismo identificador', async () => {
    await sinGuardar(db, async (tx) => {
      await cargarCatalogo(tx);
      const antes = await catalogo(tx);
      await tx.simboloBraille.update({ where: { caracter: 'd' }, data: { nombreHablado: 'dee' } });
      await cargarCatalogo(tx);

      expect(antes.simbolos).toHaveLength(33);
      expect(await catalogo(tx)).toEqual(antes);
    });
  });

  // La e y la i son espejo: es la confusión más probable. La base no admite dos letras con la misma
  // máscara, ni siquiera por un momento, y lo mismo pasa con dos signos en la misma posición.
  it('corrige dos letras con las máscaras y las posiciones intercambiadas', async () => {
    await sinGuardar(db, async (tx) => {
      await cargarCatalogo(tx);
      const antes = await catalogo(tx);
      const intercambiar = async (caracter: string, mascara: number, orden: number) => {
        const { id: simboloId } = await tx.simboloBraille.update({
          where: { caracter },
          data: { mascara },
        });
        await tx.moduloSimbolo.updateMany({
          where: { simboloId, modulo: { codigo: 'M1' } },
          data: { orden },
        });
      };
      await intercambiar('e', 63, 90);
      await intercambiar('i', 17, 5);
      await intercambiar('e', 10, 9);
      await cargarCatalogo(tx);

      expect(await signosDe(tx, 'M1')).toEqual(expect.arrayContaining(['1.5 e 17', '1.9 i 10']));
      expect(await catalogo(tx)).toEqual(antes);
    });
  });

  it('falla si otra metodología ya es la predeterminada', async () => {
    await sinGuardar(db, async (tx) => {
      await ejecutar(tx, [metodologia({ nombre: 'Otra', es_predeterminada: true })]);
      const error = await cargarCatalogo(tx).then(
        () => undefined,
        (e: unknown) => mensajeDeLaBase(e),
      );

      expect(error).toContain('uq_metodologia_predeterminada');
    });
  });

  // Pasa si una letra cambia de módulo en el catálogo. Quitar la relación anterior exigiría borrar, y
  // puede tener progreso: eso se resuelve con una migración.
  it('se detiene si un módulo predefinido tiene un signo que no le corresponde', async () => {
    await sinGuardar(db, async (tx) => {
      await cargarCatalogo(tx);
      const { id: moduloId } = await tx.modulo.findUniqueOrThrow({ where: { codigo: 'M1' } });
      await tx.moduloSimbolo.updateMany({
        where: { simboloId: await idDe(tx, 'k') },
        data: { moduloId, orden: 11 },
      });
      const antes = await catalogo(tx);

      await expect(cargarCatalogo(tx)).rejects.toThrow('M1: k');
      expect(await catalogo(tx)).toEqual(antes);
    });
  });

  it('si se interrumpe a la mitad, no deja nada guardado', async () => {
    let relaciones = 0;
    const interrumpido = db.$extends({
      query: {
        moduloSimbolo: {
          upsert: ({ args, query }) => {
            relaciones += 1;
            if (relaciones === 20) throw new Error('interrupción');
            return query(args);
          },
        },
      },
    }) as unknown as PrismaClient;

    await expect(cargarDatosIniciales(interrumpido)).rejects.toThrow('interrupción');
    const { roles, predeterminadas, modulos, simbolos } = await catalogo(db);
    expect([roles, predeterminadas, modulos, simbolos]).toEqual([[], [], [], []]);
  });
});
