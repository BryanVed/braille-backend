import { insertar, probarCasos } from './soporte/casos.js';
import {
  ADMINISTRADOR,
  AHORA,
  CONTENIDO,
  CUENTA_PRUEBA,
  ESTUDIANTE,
  GRUPO,
  habilitacion,
  id,
  intento,
  LETRA_D,
  LETRA_F,
  MODULO,
  PERSONAS,
  PUNTO_3,
  sesion,
  SIMBOLOS,
  TUTOR,
} from './soporte/datos.js';

const SESION = id(1);
const SESION_DE_OTRO = id(2);

describe('HabilitacionInvestigacionAutonoma', () => {
  probarCasos(PERSONAS, [
    { nombre: 'habilitación vigente', sentencia: habilitacion() },
    {
      nombre: 'dos habilitaciones para la misma jornada',
      rechaza: 'uq_habilitacion_jornada',
      antes: [habilitacion()],
      sentencia: habilitacion(),
    },
    {
      nombre: 'habilitación cancelada en la misma jornada',
      antes: [habilitacion()],
      sentencia: habilitacion({ estado: 'cancelada', cancelada_en: AHORA }),
    },
    {
      nombre: 'habilitación consumida sin fecha',
      rechaza: 'ck_habilitacion_estado',
      sentencia: habilitacion({ estado: 'consumida' }),
    },
    {
      nombre: 'habilitación vigente con fecha de cancelación',
      rechaza: 'ck_habilitacion_estado',
      sentencia: habilitacion({ cancelada_en: AHORA }),
    },
  ]);
});

describe('SesionPractica (RF-39a, RN-44)', () => {
  const autonoma = { tipo: 'autonoma', abierta_por: ESTUDIANTE };

  probarCasos(
    [...PERSONAS, ...CONTENIDO, habilitacion({ id: id(5) })],
    [
      {
        nombre: 'guiada con grupo y tiempo de cierre',
        sentencia: sesion({ grupo_id: GRUPO, tiempo_cierre_s: 3 }),
      },
      {
        nombre: 'guiada de investigación con tutor acompañante',
        sentencia: sesion({
          finalidad: 'investigacion',
          abierta_por: ADMINISTRADOR,
          tutor_acompanante_id: TUTOR,
        }),
      },
      { nombre: 'autónoma ordinaria', sentencia: sesion(autonoma) },
      {
        nombre: 'autónoma de investigación con habilitación',
        sentencia: sesion({
          ...autonoma,
          finalidad: 'investigacion',
          habilitacion_autonoma_id: id(5),
        }),
      },
      {
        nombre: 'autónoma de investigación sin habilitación',
        rechaza: 'ck_sesion_habilitacion',
        sentencia: sesion({ ...autonoma, finalidad: 'investigacion' }),
      },
      {
        nombre: 'prueba guiada con cuenta de prueba',
        sentencia: sesion({
          estudiante_id: CUENTA_PRUEBA,
          finalidad: 'prueba',
          abierta_por: ADMINISTRADOR,
        }),
      },
      {
        nombre: 'prueba autónoma',
        rechaza: 'ck_sesion_prueba',
        sentencia: sesion({
          estudiante_id: CUENTA_PRUEBA,
          tipo: 'autonoma',
          finalidad: 'prueba',
          abierta_por: CUENTA_PRUEBA,
        }),
      },
      {
        nombre: 'guiada que abre el propio estudiante',
        rechaza: 'ck_sesion_apertura',
        sentencia: sesion({ abierta_por: ESTUDIANTE }),
      },
      {
        nombre: 'sesión sin metodología',
        rechaza: 'metodologia_id',
        sentencia: sesion({ metodologia_id: null }),
      },
      {
        nombre: 'tiempo de cierre de 31 s',
        rechaza: 'ck_sesion_cierre',
        sentencia: sesion({ tiempo_cierre_s: 31 }),
      },
      { nombre: 'sesión abierta', sentencia: sesion({ fecha_fin: null }) },
      {
        nombre: 'segunda sesión abierta del mismo estudiante',
        rechaza: 'uq_sesion_abierta',
        antes: [sesion({ fecha_fin: null })],
        sentencia: sesion({ codigo_sesion: 'S-2', fecha_fin: null }),
      },
      { nombre: 'cerrada con un fin estimado', sentencia: sesion({ fin_estimado: true }) },
      {
        nombre: 'abierta con un fin estimado',
        rechaza: 'ck_sesion_fin_estimado',
        sentencia: sesion({ fecha_fin: null, fin_estimado: true }),
      },
      {
        nombre: 'última actividad anterior al inicio',
        rechaza: 'ck_sesion_actividad',
        sentencia: sesion({ ultima_actividad_en: '2026-01-15T09:59:59Z' }),
      },
      {
        nombre: 'sesión sin última actividad',
        rechaza: 'ultima_actividad_en',
        sentencia: sesion({ ultima_actividad_en: null }),
      },
    ],
  );
});

describe('ProgresoModulo (RF-48)', () => {
  const progreso = (cambios: Record<string, unknown> = {}) =>
    insertar('ProgresoModulo', {
      usuario_id: ESTUDIANTE,
      modulo_id: MODULO,
      fase: 'lectura',
      estado: 'aprobado',
      fecha_inicio: AHORA,
      fecha_aprobacion: AHORA,
      sesion_aprobacion_id: SESION,
      ...cambios,
    });

  probarCasos(
    [
      ...PERSONAS,
      ...CONTENIDO,
      sesion({ id: SESION }),
      sesion({ id: SESION_DE_OTRO, codigo_sesion: 'S-2', estudiante_id: CUENTA_PRUEBA }),
    ],
    [
      { nombre: 'fase aprobada con su sesión', sentencia: progreso() },
      {
        nombre: 'fase aprobada sin sesión',
        rechaza: 'ck_progreso_aprobacion',
        sentencia: progreso({ sesion_aprobacion_id: null }),
      },
      {
        nombre: 'fase en curso con sesión de aprobación',
        rechaza: 'ck_progreso_aprobacion',
        sentencia: progreso({ estado: 'en_curso', fecha_aprobacion: null }),
      },
      {
        nombre: 'fase aprobada en la sesión de otro estudiante',
        rechaza: 'fk_progreso_sesion',
        sentencia: progreso({ sesion_aprobacion_id: SESION_DE_OTRO }),
      },
      {
        nombre: 'fase en curso',
        sentencia: progreso({
          estado: 'en_curso',
          fecha_aprobacion: null,
          sesion_aprobacion_id: null,
        }),
      },
    ],
  );
});

describe('ProgresoSignoModulo', () => {
  probarCasos(
    [...PERSONAS, ...CONTENIDO, ...SIMBOLOS],
    [
      {
        nombre: 'avance en un signo que no es del módulo',
        rechaza: 'ProgresoSignoModulo_modulo_id_simbolo_id_fkey',
        sentencia: insertar('ProgresoSignoModulo', {
          usuario_id: ESTUDIANTE,
          modulo_id: MODULO,
          simbolo_id: LETRA_D,
          actualizado_en: AHORA,
        }),
      },
    ],
  );
});

describe('Intento (RF-23)', () => {
  const SIMULTANEO = {
    orientacion_efectiva: 'directa',
    modo_escritura: 'simultaneo',
    tiempo_cierre_s: null,
  };
  const RECONOCIMIENTO = {
    tipo_actividad: 'reconocimiento_signo',
    simbolo_elegido_id: LETRA_F,
    mascara_respuesta: null,
    resultado: 'error',
    origen_entrada: null,
    orientacion_efectiva: null,
    modo_escritura: null,
    tiempo_cierre_s: null,
  };
  const DICTADO = {
    tipo_actividad: 'dictado_punto',
    simbolo_esperado_id: PUNTO_3,
    mascara_esperada: 4,
    mascara_respuesta: 4,
    resultado: 'acierto',
    modo_escritura: null,
    tiempo_cierre_s: null,
  };

  probarCasos(
    [...PERSONAS, ...CONTENIDO, ...SIMBOLOS, sesion({ id: SESION })],
    [
      { nombre: 'formación con cierre de 3 s', sentencia: intento() },
      { nombre: 'formación con 1 s', sentencia: intento({ tiempo_cierre_s: 1 }) },
      { nombre: 'formación con 30 s', sentencia: intento({ tiempo_cierre_s: 30 }) },
      {
        nombre: 'formación sin tiempo de cierre',
        rechaza: 'ck_intento_cierre',
        sentencia: intento({ tiempo_cierre_s: null }),
      },
      {
        nombre: 'formación con 0 s',
        rechaza: 'ck_intento_cierre',
        sentencia: intento({ tiempo_cierre_s: 0 }),
      },
      {
        nombre: 'formación con 31 s',
        rechaza: 'ck_intento_cierre',
        sentencia: intento({ tiempo_cierre_s: 31 }),
      },
      { nombre: 'simultáneo sin tiempo de cierre', sentencia: intento(SIMULTANEO) },
      {
        nombre: 'simultáneo con tiempo de cierre',
        rechaza: 'ck_intento_cierre',
        sentencia: intento({ ...SIMULTANEO, tiempo_cierre_s: 3 }),
      },
      {
        nombre: 'resultado espejo',
        sentencia: intento({ mascara_respuesta: 11, resultado: 'espejo' }),
      },
      {
        nombre: 'teclado en modo simultáneo',
        sentencia: intento({
          ...SIMULTANEO,
          mascara_respuesta: 25,
          resultado: 'acierto',
          origen_entrada: 'teclado',
        }),
      },
      { nombre: 'reconocimiento de un signo', sentencia: intento(RECONOCIMIENTO) },
      {
        nombre: 'reconocimiento con tiempo de cierre',
        rechaza: 'ck_intento_c',
        sentencia: intento({ ...RECONOCIMIENTO, tiempo_cierre_s: 3 }),
      },
      {
        nombre: 'reconocimiento con un acierto falso',
        rechaza: 'ck_intento_resultado',
        sentencia: intento({ ...RECONOCIMIENTO, resultado: 'acierto' }),
      },
      { nombre: 'dictado de un punto', sentencia: intento(DICTADO) },
      {
        nombre: 'dictado con tiempo de cierre',
        rechaza: 'ck_intento_c',
        sentencia: intento({ ...DICTADO, tiempo_cierre_s: 3 }),
      },
      {
        nombre: 'dictado con resultado espejo',
        rechaza: 'ck_intento_resultado',
        sentencia: intento({ ...DICTADO, mascara_respuesta: 32, resultado: 'espejo' }),
      },
      {
        nombre: 'teclado con orientación de pizarra (RF-14)',
        rechaza: 'ck_intento_teclado_directa',
        sentencia: intento({ origen_entrada: 'teclado' }),
      },
      {
        nombre: 'botones con pizarra y simultáneo (RF-12, RF-54)',
        rechaza: 'ck_intento_botones_pizarra',
        sentencia: intento({ ...SIMULTANEO, orientacion_efectiva: 'pizarra' }),
      },
      {
        nombre: 'escritura con un acierto falso',
        rechaza: 'ck_intento_resultado',
        sentencia: intento({ resultado: 'acierto' }),
      },
      {
        nombre: 'escritura sin origen de la entrada',
        rechaza: 'ck_intento_campos',
        sentencia: intento({ origen_entrada: null }),
      },
      {
        nombre: 'intento de un estudiante distinto del de la sesión',
        rechaza: 'fk_intento_sesion',
        sentencia: intento({ estudiante_id: TUTOR }),
      },
      {
        nombre: 'el mismo intento dos veces',
        rechaza: 'Intento_pkey',
        antes: [intento()],
        sentencia: intento(),
      },
    ],
  );
});
