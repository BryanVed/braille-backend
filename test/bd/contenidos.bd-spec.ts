import { insertar, probarCasos } from './soporte/casos.js';
import {
  asignacion,
  CONTENIDO,
  ESTUDIANTE,
  grupo,
  GRUPO,
  id,
  metodologia,
  modulo,
  MODULO,
  MODULO_PROPIO,
  moduloPropio,
  OTRO_GRUPO,
  PERSONAS,
  simbolo,
  usuario,
} from './soporte/datos.js';

describe('Metodologia', () => {
  const predeterminada = metodologia({ nombre: 'Series', es_predeterminada: true });

  probarCasos(
    [],
    [
      { nombre: 'metodología predeterminada', sentencia: predeterminada },
      {
        nombre: 'segunda metodología predeterminada',
        rechaza: 'uq_metodologia_predeterminada',
        antes: [predeterminada],
        sentencia: metodologia({ nombre: 'Otra', es_predeterminada: true }),
      },
      {
        nombre: 'metodología no predeterminada',
        antes: [predeterminada],
        sentencia: metodologia({ nombre: 'Otra' }),
      },
      {
        nombre: 'varias metodologías no predeterminadas',
        antes: [predeterminada, metodologia({ nombre: 'Otra' })],
        sentencia: metodologia({ nombre: 'Tercera' }),
      },
    ],
  );
});

describe('Modulo', () => {
  probarCasos(
    [...PERSONAS, ...CONTENIDO],
    [
      { nombre: 'módulo del núcleo', sentencia: modulo() },
      { nombre: 'módulo propio del tutor (RF-41a)', sentencia: moduloPropio() },
      {
        nombre: 'módulo propio sin dueño',
        rechaza: 'ck_modulo_propio',
        sentencia: moduloPropio({ creado_por: null }),
      },
      {
        nombre: 'módulo del núcleo sin metodología',
        rechaza: 'ck_modulo_propio',
        sentencia: modulo({ metodologia_id: null }),
      },
    ],
  );
});

describe('Grupo (RF-31)', () => {
  const OTRO_TUTOR = id(10);
  const repetido = 'uq_grupo_tutor_nombre';
  const conNombre = (nombre: string) => grupo({ nombre });
  const antes = [conNombre('Niñez Á')];

  probarCasos(
    [...PERSONAS, ...CONTENIDO],
    [
      { nombre: 'mismo nombre', rechaza: repetido, antes, sentencia: conNombre('Niñez Á') },
      {
        nombre: 'cambian las mayúsculas, también la ñ y las tildes',
        rechaza: repetido,
        antes,
        sentencia: conNombre('NIÑEZ á'),
      },
      {
        nombre: 'cambian los espacios de alrededor y los interiores',
        rechaza: repetido,
        antes,
        sentencia: conNombre(' Niñez \u00A0 \u2003Á  '),
      },
      {
        nombre: 'la misma tilde escrita de otra forma Unicode',
        rechaza: repetido,
        antes,
        sentencia: conNombre('Nin\u0303ez A\u0301'),
      },
      { nombre: 'sin la tilde es otro nombre', antes, sentencia: conNombre('Niñez A') },
      { nombre: 'sin la virgulilla es otro nombre', antes, sentencia: conNombre('Ninez Á') },
      { nombre: 'sin el espacio es otro nombre', antes, sentencia: conNombre('NiñezÁ') },
      {
        nombre: 'el mismo nombre con otro tutor',
        antes: [...antes, usuario({ id: OTRO_TUTOR })],
        sentencia: grupo({ nombre: 'Niñez Á', tutor_id: OTRO_TUTOR }),
      },
    ],
  );
});

describe('AsignacionModulo (RF-32b)', () => {
  const alGrupo = asignacion({ grupo_id: GRUPO });
  const alEstudiante = asignacion({ usuario_id: ESTUDIANTE });

  probarCasos(
    [...PERSONAS, ...CONTENIDO],
    [
      { nombre: 'módulo asignado a un grupo', sentencia: alGrupo },
      {
        nombre: 'dos módulos en la misma posición del grupo',
        rechaza: 'uq_asignacion_grupo_orden',
        antes: [alGrupo],
        sentencia: asignacion({ grupo_id: GRUPO, modulo_id: MODULO_PROPIO }),
      },
      {
        nombre: 'el mismo módulo dos veces en el grupo',
        rechaza: 'uq_asignacion_grupo_modulo',
        antes: [alGrupo],
        sentencia: asignacion({ grupo_id: GRUPO, orden: 2 }),
      },
      {
        nombre: 'la misma posición en otro grupo',
        antes: [alGrupo],
        sentencia: asignacion({ grupo_id: OTRO_GRUPO }),
      },
      { nombre: 'módulo asignado a un estudiante', antes: [alGrupo], sentencia: alEstudiante },
      {
        nombre: 'dos módulos en la misma posición del estudiante',
        rechaza: 'uq_asignacion_usuario_orden',
        antes: [alEstudiante],
        sentencia: asignacion({ usuario_id: ESTUDIANTE, modulo_id: MODULO_PROPIO }),
      },
      {
        nombre: 'asignación con dos destinos',
        rechaza: 'ck_asignacion_destino',
        sentencia: asignacion({ grupo_id: GRUPO, usuario_id: ESTUDIANTE }),
      },
      {
        nombre: 'asignación sin destino',
        rechaza: 'ck_asignacion_destino',
        sentencia: asignacion(),
      },
    ],
  );
});

describe('SimboloBraille y ModuloSimbolo', () => {
  const punto1 = simbolo({ id: id(21), caracter: 'punto-1', tipo: 'punto', mascara: 1 });
  const letraA = simbolo({ id: id(22), caracter: 'a', mascara: 1 });
  const enModulo = (simboloId: string, orden: number) =>
    insertar('ModuloSimbolo', { modulo_id: MODULO, simbolo_id: simboloId, bloque: 1, orden });

  probarCasos(
    [...PERSONAS, ...CONTENIDO],
    [
      { nombre: 'un punto', sentencia: punto1 },
      { nombre: 'letra con la misma máscara que un punto', antes: [punto1], sentencia: letraA },
      {
        nombre: 'dos letras con la misma máscara',
        rechaza: 'uq_simbolo_mascara',
        antes: [letraA],
        sentencia: simbolo({ caracter: 'b', mascara: 1 }),
      },
      {
        nombre: 'máscara fuera de los seis puntos',
        rechaza: 'ck_simbolo_mascara',
        sentencia: simbolo({ mascara: 64 }),
      },
      { nombre: 'signo en un módulo', antes: [letraA], sentencia: enModulo(id(22), 1) },
      {
        nombre: 'dos signos en la misma posición del bloque',
        rechaza: 'ModuloSimbolo_modulo_id_bloque_orden_key',
        antes: [punto1, letraA, enModulo(id(21), 1)],
        sentencia: enModulo(id(22), 1),
      },
    ],
  );
});
