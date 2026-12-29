import type { ContenidosService, ModuloConSignos } from '../contenidos/contenidos.service.js';
import type { Fase, Prisma, SesionPractica } from '../generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

export interface AvanceDeSigno {
  signo: string;
  presentado: boolean;
  acertado: boolean;
}

export interface AvanceDeModulo {
  id: string;
  codigo: string;
  nombre: string;
  lecturaCompleta: boolean;
  aprobado: boolean;
  signos: AvanceDeSigno[];
}

/** Lo que cuenta para la fase de escritura: escribir la letra o marcar el punto dictado (RF-48, RF-44). */
const ACIERTO_QUE_CUENTA = {
  resultado: 'ACIERTO',
  tipoActividad: { in: ['ESCRITURA_SIGNO', 'DICTADO_PUNTO'] },
} satisfies Prisma.IntentoWhereInput;

/**
 * El avance del estudiante en cada módulo de una metodología. Los aciertos salen de los intentos, así que cuentan
 * también los que se guardaron antes de llevar el progreso.
 */
export async function avanceDe(
  tx: Tx,
  contenidos: ContenidosService,
  estudianteId: string,
  metodologiaId: string,
): Promise<AvanceDeModulo[]> {
  const modulos = await contenidos.modulosDe(tx, metodologiaId);
  const moduloId = { in: modulos.map(({ id }) => id) };
  const clave = (modulo: string, signo: string) => `${modulo} ${signo}`;
  const aprobadas = new Set(
    (
      await tx.progresoModulo.findMany({
        where: { usuarioId: estudianteId, moduloId, estado: 'APROBADO' },
      })
    ).map((fila) => clave(fila.moduloId, fila.fase)),
  );
  const presentados = new Set(
    (
      await tx.progresoSignoModulo.findMany({
        where: { usuarioId: estudianteId, moduloId, presentado: true },
      })
    ).map((fila) => clave(fila.moduloId, fila.simboloId)),
  );
  const acertados = new Set(
    (
      await tx.intento.groupBy({
        by: ['moduloId', 'simboloEsperadoId'],
        where: { estudianteId, moduloId, ...ACIERTO_QUE_CUENTA },
      })
    ).map((grupo) => clave(grupo.moduloId, grupo.simboloEsperadoId)),
  );

  return modulos.map((modulo) => {
    const { id, codigo, nombre } = modulo;
    const signos = modulo.signos.map((signo) => ({
      signo: signo.caracter,
      presentado: presentados.has(clave(id, signo.id)),
      acertado: acertados.has(clave(id, signo.id)),
    }));
    const lecturaCompleta = aprobadas.has(clave(id, 'LECTURA'));
    const cumple =
      signos.every(({ acertado }) => acertado) && (lecturaCompleta || seApruebaSinLectura(modulo));
    return {
      id,
      codigo,
      nombre,
      lecturaCompleta,
      // Un módulo aprobado lo sigue estando aunque después reciba otro signo.
      aprobado: aprobadas.has(clave(id, 'ESCRITURA')) || cumple,
      signos,
    };
  });
}

/**
 * Anota que un signo se presentó (RN-32). Queda la fecha más antigua. Las cuentas ya deben estar bloqueadas.
 * Responde falso si es el reenvío del aviso que dejó esa fecha: no es uso nuevo.
 */
export async function anotarPresentacion(
  tx: Tx,
  modulo: ModuloConSignos,
  simboloId: string,
  practica: SesionPractica,
  realizadoEn: Date,
  ahora: Date,
): Promise<boolean> {
  const deEste = { usuarioId: practica.estudianteId, moduloId: modulo.id, simboloId };
  const previa = await tx.progresoSignoModulo.findUnique({
    where: { usuarioId_moduloId_simboloId: deEste },
  });
  const primera = previa?.primeraPresentacionEn;
  if (primera && primera <= realizadoEn) return primera < realizadoEn;
  const cambio = { presentado: true, primeraPresentacionEn: realizadoEn, actualizadoEn: ahora };
  await tx.progresoSignoModulo.upsert({
    where: { usuarioId_moduloId_simboloId: deEste },
    create: { ...deEste, ...cambio },
    update: cambio,
  });
  await avanzarLectura(tx, modulo, practica);
  await avanzarEscritura(tx, modulo, practica.estudianteId, ahora);
  return true;
}

/** Anota un acierto ya guardado, si cuenta para la escritura. Quita la marca de pendiente (RN-39). */
export async function anotarAcierto(
  tx: Tx,
  modulo: ModuloConSignos,
  simboloId: string,
  estudianteId: string,
  ahora: Date,
): Promise<void> {
  await tx.progresoSignoModulo.updateMany({
    where: { usuarioId: estudianteId, moduloId: modulo.id, simboloId, pendienteRepaso: true },
    data: { pendienteRepaso: false, actualizadoEn: ahora },
  });
  await avanzarEscritura(tx, modulo, estudianteId, ahora);
}

export const cuentaParaEscritura = (actividad: string, resultado: string): boolean =>
  resultado === ACIERTO_QUE_CUENTA.resultado &&
  (ACIERTO_QUE_CUENTA.tipoActividad.in as string[]).includes(actividad);

/**
 * Los signos que sirven para el reconocimiento (RN-33): las letras presentadas de este módulo y de los aprobados.
 */
export async function elegibles(
  tx: Tx,
  contenidos: ContenidosService,
  estudianteId: string,
  moduloId: string,
): Promise<Set<string>> {
  const aprobados = await tx.progresoModulo.findMany({
    where: { usuarioId: estudianteId, fase: 'ESCRITURA', estado: 'APROBADO' },
    select: { moduloId: true },
  });
  const presentados = await tx.progresoSignoModulo.findMany({
    where: {
      usuarioId: estudianteId,
      presentado: true,
      moduloId: { in: [moduloId, ...aprobados.map((fila) => fila.moduloId)] },
    },
    select: { simboloId: true },
  });
  return new Set(
    await contenidos.soloLetras(
      tx,
      presentados.map(({ simboloId }) => simboloId),
    ),
  );
}

/** La lectura se completa al presentar todos los signos. La sesión es la del aviso que la completó. */
async function avanzarLectura(
  tx: Tx,
  modulo: ModuloConSignos,
  { id: sesionId, estudianteId }: SesionPractica,
): Promise<void> {
  if (await estaAprobada(tx, modulo.id, estudianteId, 'LECTURA')) return;
  const filas = await tx.progresoSignoModulo.findMany({
    where: { usuarioId: estudianteId, moduloId: modulo.id, presentado: true },
  });
  const primeras = new Map(filas.map((fila) => [fila.simboloId, fila.primeraPresentacionEn!]));
  await guardarFase(tx, modulo, estudianteId, 'LECTURA', primeras, true, () =>
    Promise.resolve(sesionId),
  );
}

/**
 * La escritura se completa con un acierto en cada signo, y con ella se aprueba el módulo (RN-35). Todo sale de los
 * intentos guardados: así, uno que llega tarde deja la fecha y la sesión de la respuesta que de verdad la completó.
 */
async function avanzarEscritura(
  tx: Tx,
  modulo: ModuloConSignos,
  estudianteId: string,
  ahora: Date,
): Promise<void> {
  if (await estaAprobada(tx, modulo.id, estudianteId, 'ESCRITURA')) return;
  const deEste = { estudianteId, moduloId: modulo.id, ...ACIERTO_QUE_CUENTA };
  const grupos = await tx.intento.groupBy({
    by: ['simboloEsperadoId'],
    where: deEste,
    _min: { realizadoEn: true },
  });
  const primeros = new Map(grupos.map((g) => [g.simboloEsperadoId, g._min.realizadoEn!]));
  if (primeros.size === 0) return;

  const acertados = [...primeros.keys()];
  await tx.progresoSignoModulo.createMany({
    data: acertados.map((simboloId) => ({
      usuarioId: estudianteId,
      moduloId: modulo.id,
      simboloId,
      actualizadoEn: ahora,
    })),
    skipDuplicates: true,
  });
  await tx.progresoSignoModulo.updateMany({
    where: {
      usuarioId: estudianteId,
      moduloId: modulo.id,
      simboloId: { in: acertados },
      acertadoEscritura: false,
    },
    data: { acertadoEscritura: true, actualizadoEn: ahora },
  });

  const puede =
    seApruebaSinLectura(modulo) || (await estaAprobada(tx, modulo.id, estudianteId, 'LECTURA'));
  await guardarFase(
    tx,
    modulo,
    estudianteId,
    'ESCRITURA',
    primeros,
    puede,
    async (simboloEsperadoId, realizadoEn) => {
      const { sesionId } = await tx.intento.findFirstOrThrow({
        where: { ...deEste, simboloEsperadoId, realizadoEn },
        orderBy: { id: 'asc' },
      });
      return sesionId;
    },
  );
}

/**
 * Guarda una fase que no está aprobada. `primeras` dice cuándo se cumplió cada signo: la fase empieza con la más
 * antigua y se completa con la más reciente. `sesionDe` busca la sesión de esa última.
 */
async function guardarFase(
  tx: Tx,
  { id: moduloId, signos }: ModuloConSignos,
  usuarioId: string,
  fase: Fase,
  primeras: Map<string, Date>,
  puede: boolean,
  sesionDe: (simboloId: string, en: Date) => Promise<string>,
): Promise<void> {
  const enOrden = [...primeras].sort(([, una], [, otra]) => una.getTime() - otra.getTime());
  const [primera, ultima] = [enOrden[0]!, enOrden.at(-1)!];
  const completa = puede && signos.every(({ id }) => primeras.has(id));
  const cambio = {
    fechaInicio: primera[1],
    ...(completa
      ? {
          estado: 'APROBADO' as const,
          fechaAprobacion: ultima[1],
          sesionAprobacionId: await sesionDe(...ultima),
        }
      : { estado: 'EN_CURSO' as const }),
  };
  await tx.progresoModulo.upsert({
    where: { usuarioId_moduloId_fase: { usuarioId, moduloId, fase } },
    create: { usuarioId, moduloId, fase, ...cambio },
    update: cambio,
  });
}

/** Una fase aprobada no cambia más (RN-35, RN-39). */
const estaAprobada = async (tx: Tx, moduloId: string, usuarioId: string, fase: Fase) =>
  (await tx.progresoModulo.count({ where: { usuarioId, moduloId, fase, estado: 'APROBADO' } })) > 0;

/** El módulo 0 se aprueba solo con el dictado de sus puntos (RF-44, RN-31). */
const seApruebaSinLectura = ({ esCajetin }: ModuloConSignos) => esCajetin;
