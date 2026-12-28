import { insertar, type Sentencia } from './casos.js';

// Datos ficticios. Cada función devuelve una fila válida; los casos cambian solo lo que prueban.
type Cambios = Record<string, unknown>;

export const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const AHORA = '2026-01-15T10:00:00Z';

export const ESTUDIANTE = id(1);
export const CUENTA_PRUEBA = id(2);
export const ADMINISTRADOR = id(8);
export const TUTOR = id(9);
export const METODOLOGIA = id(1);
export const MODULO = id(1);
export const MODULO_PROPIO = id(2);
export const GRUPO = id(1);
export const OTRO_GRUPO = id(2);
export const PUNTO_3 = id(3);
export const LETRA_D = id(4);
export const LETRA_F = id(6);

export const usuario = (cambios: Cambios = {}): Sentencia =>
  insertar('Usuario', {
    nombre_o_seudonimo: 'Ana',
    es_menor_edad: false,
    estado_cuenta: 'activa',
    fecha_registro: AHORA,
    ...cambios,
  });

export const autorizacion = (cambios: Cambios = {}): Sentencia =>
  insertar('RegistroAutorizacion', {
    usuario_id: ESTUDIANTE,
    tipo: 'datos_sensibles',
    otorgado_por: 'titular',
    version_formato: 'v1',
    fecha_otorgamiento: AHORA,
    ...cambios,
  });

export const token = (cambios: Cambios = {}): Sentencia =>
  insertar('TokenRecuperacion', {
    usuario_id: TUTOR,
    proposito: 'recuperar_contrasena',
    token_hash: 'huella',
    creado_en: AHORA,
    expira_en: '2026-01-15T11:00:00Z',
    ...cambios,
  });

export const participacion = (cambios: Cambios = {}): Sentencia =>
  insertar('ParticipacionInvestigacion', {
    usuario_id: ESTUDIANTE,
    incluido_muestra: true,
    fecha_inclusion: AHORA,
    registrado_por: ADMINISTRADOR,
    ...cambios,
  });

export const metodologia = (cambios: Cambios = {}): Sentencia =>
  insertar('Metodologia', { nombre: 'Series', fuente: 'x', es_predeterminada: false, ...cambios });

export const modulo = (cambios: Cambios = {}): Sentencia =>
  insertar('Modulo', {
    metodologia_id: METODOLOGIA,
    nombre: 'Módulo',
    orden: 1,
    tipo_modulo: 'nucleo',
    es_predefinido: true,
    ...cambios,
  });

export const moduloPropio = (cambios: Cambios = {}): Sentencia =>
  modulo({
    tipo_modulo: 'propio',
    es_predefinido: false,
    metodologia_id: null,
    creado_por: TUTOR,
    ...cambios,
  });

export const grupo = (cambios: Cambios = {}): Sentencia =>
  insertar('Grupo', {
    nombre: 'Grupo',
    tutor_id: TUTOR,
    metodologia_id: METODOLOGIA,
    fecha_creacion: AHORA,
    ...cambios,
  });

export const asignacion = (cambios: Cambios = {}): Sentencia =>
  insertar('AsignacionModulo', {
    modulo_id: MODULO,
    asignado_por: TUTOR,
    orden: 1,
    fecha_asignacion: AHORA,
    ...cambios,
  });

export const simbolo = (cambios: Cambios = {}): Sentencia =>
  insertar('SimboloBraille', {
    caracter: 'd',
    nombre_hablado: 'de',
    tipo: 'letra_nucleo',
    mascara: 25,
    ...cambios,
  });

export const habilitacion = (cambios: Cambios = {}): Sentencia =>
  insertar('HabilitacionInvestigacionAutonoma', {
    estudiante_id: ESTUDIANTE,
    habilitada_por: ADMINISTRADOR,
    fecha_jornada: '2026-01-15',
    estado: 'vigente',
    creada_en: AHORA,
    ...cambios,
  });

/** Sesión guiada, ordinaria y ya cerrada, que abrió el tutor. */
export const sesion = (cambios: Cambios = {}): Sentencia =>
  insertar('SesionPractica', {
    codigo_sesion: 'S-1',
    estudiante_id: ESTUDIANTE,
    tipo: 'guiada',
    finalidad: 'ordinaria',
    abierta_por: TUTOR,
    metodologia_id: METODOLOGIA,
    modo_narracion_sesion: 'voz_sitio',
    fecha_inicio: AHORA,
    ultima_actividad_en: AHORA,
    fecha_fin: '2026-01-15T10:30:00Z',
    ...cambios,
  });

/** Escritura de la d en formación, con botones y pizarra: faltó el punto 5. */
export const intento = (cambios: Cambios = {}): Sentencia =>
  insertar('Intento', {
    id: id(1),
    estudiante_id: ESTUDIANTE,
    sesion_id: id(1),
    modulo_id: MODULO,
    tipo_actividad: 'escritura_signo',
    simbolo_esperado_id: LETRA_D,
    mascara_esperada: 25,
    mascara_respuesta: 9,
    resultado: 'faltante',
    origen_entrada: 'botones',
    orientacion_efectiva: 'pizarra',
    modo_escritura: 'formacion',
    tiempo_cierre_s: 3,
    tiempo_desde_inicio_ms: 0,
    duracion_respuesta_ms: 0,
    realizado_en: AHORA,
    ...cambios,
  });

export const PERSONAS: Sentencia[] = [
  usuario({ id: ESTUDIANTE, edad_declarada: 30 }),
  usuario({ id: CUENTA_PRUEBA, es_cuenta_prueba: true }),
  usuario({ id: ADMINISTRADOR, correo: 'administrador@ejemplo.test' }),
  usuario({ id: TUTOR, correo: 'tutor@ejemplo.test' }),
];

export const CONTENIDO: Sentencia[] = [
  metodologia({ id: METODOLOGIA, es_predeterminada: true }),
  modulo({ id: MODULO }),
  moduloPropio({ id: MODULO_PROPIO }),
  grupo({ id: GRUPO }),
  grupo({ id: OTRO_GRUPO, nombre: 'Otro grupo' }),
];

export const SIMBOLOS: Sentencia[] = [
  simbolo({
    id: PUNTO_3,
    caracter: 'punto-3',
    nombre_hablado: 'punto tres',
    tipo: 'punto',
    mascara: 4,
  }),
  simbolo({ id: LETRA_D }),
  simbolo({ id: LETRA_F, caracter: 'f', nombre_hablado: 'efe', mascara: 11 }),
];
