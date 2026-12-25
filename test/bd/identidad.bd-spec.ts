import { insertar, probarCasos, sql } from './soporte/casos.js';
import {
  ADMINISTRADOR,
  AHORA,
  autorizacion,
  CONTENIDO,
  ESTUDIANTE,
  id,
  participacion,
  PERSONAS,
  token,
  TUTOR,
  usuario,
} from './soporte/datos.js';

const PERSONA = id(50);

describe('Usuario', () => {
  const autorregistrada = usuario({ id: PERSONA, es_autoregistro: true, edad_declarada: 18 });
  const suprimir = sql(
    `UPDATE "Usuario" SET estado_cuenta = 'eliminada_o_anonimizada',
       nombre_o_seudonimo = 'Cuenta suprimida', edad_declarada = NULL WHERE id = '${PERSONA}'`,
  );

  probarCasos(
    [],
    [
      { nombre: 'adulto', sentencia: usuario({ edad_declarada: 30 }) },
      { nombre: 'tutor con correo', sentencia: usuario({ correo: 'tutor@ejemplo.test' }) },
      { nombre: 'administrador con correo', sentencia: usuario({ correo: 'admin@ejemplo.test' }) },
      {
        nombre: 'preregistro de menor (RF-27)',
        sentencia: usuario({ es_menor_edad: true, estado_cuenta: 'preregistro_menor' }),
      },
      {
        nombre: 'preregistro de menor con edad',
        rechaza: 'ck_usuario_preregistro_menor',
        sentencia: usuario({
          es_menor_edad: true,
          edad_declarada: 9,
          estado_cuenta: 'preregistro_menor',
        }),
      },
      {
        nombre: 'autorregistro con 17 años (RF-38)',
        rechaza: 'ck_usuario_autoregistro_adulto',
        sentencia: usuario({ es_autoregistro: true, edad_declarada: 17, es_menor_edad: true }),
      },
      { nombre: 'autorregistro con 18 años', sentencia: autorregistrada },
      {
        nombre: 'edad que contradice la marca de menor',
        rechaza: 'ck_usuario_edad',
        sentencia: usuario({ edad_declarada: 10 }),
      },
      {
        nombre: 'cuenta suprimida con el nombre original (RF-52)',
        rechaza: 'ck_usuario_suprimido',
        antes: [autorregistrada],
        sentencia: sql(
          `UPDATE "Usuario" SET estado_cuenta = 'eliminada_o_anonimizada', edad_declarada = NULL
             WHERE id = '${PERSONA}'`,
        ),
      },
      {
        nombre: 'cuenta suprimida con edad',
        rechaza: 'ck_usuario_suprimido',
        antes: [autorregistrada],
        sentencia: sql(
          `UPDATE "Usuario" SET estado_cuenta = 'eliminada_o_anonimizada',
             nombre_o_seudonimo = 'Cuenta suprimida' WHERE id = '${PERSONA}'`,
        ),
      },
      {
        nombre: 'cuenta suprimida sin datos personales',
        antes: [autorregistrada],
        sentencia: suprimir,
      },
      {
        nombre: 'cuenta suprimida que recupera el correo',
        rechaza: 'ck_usuario_suprimido',
        antes: [autorregistrada, suprimir],
        sentencia: sql(`UPDATE "Usuario" SET correo = 'x' WHERE id = '${PERSONA}'`),
      },
      {
        nombre: 'cuenta suprimida que recupera el nombre',
        rechaza: 'ck_usuario_suprimido',
        antes: [autorregistrada, suprimir],
        sentencia: sql(`UPDATE "Usuario" SET nombre_o_seudonimo = 'Luis' WHERE id = '${PERSONA}'`),
      },
      { nombre: 'cuenta de prueba (RN-44)', sentencia: usuario({ es_cuenta_prueba: true }) },
      {
        nombre: 'cuenta de prueba autorregistrada',
        rechaza: 'ck_usuario_prueba',
        sentencia: usuario({ es_cuenta_prueba: true, es_autoregistro: true, edad_declarada: 20 }),
      },
      {
        nombre: 'cuenta de prueba con seudónimo de investigación',
        rechaza: 'ck_usuario_prueba',
        sentencia: usuario({ es_cuenta_prueba: true, seudonimo_investigacion: 'P01' }),
      },
      {
        nombre: 'dos cuentas con el mismo código de acceso (RF-30)',
        rechaza: 'uq_usuario_codigo_acceso',
        antes: [usuario({ codigo_acceso_hash: 'huella' })],
        sentencia: usuario({ codigo_acceso_hash: 'huella' }),
      },
    ],
  );
});

describe('RegistroAutorizacion', () => {
  const cerrar = (motivo: string) =>
    sql(
      `UPDATE "RegistroAutorizacion" SET fecha_retiro = now(), motivo_cierre = '${motivo}'
         WHERE usuario_id = '${ESTUDIANTE}' AND tipo = 'datos_sensibles'`,
    );

  probarCasos(PERSONAS, [
    { nombre: 'primera autorización', sentencia: autorizacion() },
    {
      nombre: 'segunda autorización activa del mismo tipo',
      rechaza: 'uq_autorizacion_activa',
      antes: [autorizacion()],
      sentencia: autorizacion({ version_formato: 'v2' }),
    },
    {
      nombre: 'autorización activa de otro tipo',
      antes: [autorizacion()],
      sentencia: autorizacion({ tipo: 'consentimiento_investigacion' }),
    },
    {
      nombre: 'cierre sin motivo',
      rechaza: 'ck_autorizacion_cierre',
      antes: [autorizacion()],
      sentencia: sql(`UPDATE "RegistroAutorizacion" SET fecha_retiro = now()`),
    },
    { nombre: 'cierre por reemplazo', antes: [autorizacion()], sentencia: cerrar('reemplazo') },
    {
      nombre: 'versión nueva después del cierre',
      antes: [autorizacion(), cerrar('reemplazo')],
      sentencia: autorizacion({ version_formato: 'v2' }),
    },
    {
      nombre: 'motivo sin cierre',
      rechaza: 'ck_autorizacion_cierre',
      antes: [autorizacion()],
      sentencia: sql(`UPDATE "RegistroAutorizacion" SET motivo_cierre = 'retiro'`),
    },
    {
      nombre: 'asentimiento del menor otorgado por el acudiente',
      rechaza: 'ck_autorizacion_asentimiento',
      sentencia: autorizacion({ tipo: 'asentimiento_menor', otorgado_por: 'acudiente' }),
    },
  ]);
});

describe('TokenRecuperacion', () => {
  probarCasos(PERSONAS, [
    { nombre: 'enlace para la contraseña', sentencia: token() },
    { nombre: 'enlace para el código', sentencia: token({ proposito: 'recuperar_codigo' }) },
    { nombre: 'propósito inexistente', rechaza: 'enum', sentencia: token({ proposito: 'otro' }) },
    { nombre: 'enlace sin propósito', rechaza: 'proposito', sentencia: token({ proposito: null }) },
    {
      nombre: 'enlace que vence antes de crearse',
      rechaza: 'ck_token_fechas',
      sentencia: token({ expira_en: '2000-01-01T00:00:00Z' }),
    },
    {
      nombre: 'enlace usado antes de crearse',
      rechaza: 'ck_token_fechas',
      sentencia: token({ usado_en: '2000-01-01T00:00:00Z' }),
    },
  ]);
});

describe('SolicitudRol (RF-43)', () => {
  const solicitud = (cambios: Record<string, unknown> = {}) =>
    insertar('SolicitudRol', {
      usuario_id: ESTUDIANTE,
      rol_id: 2,
      estado: 'pendiente',
      fecha_solicitud: AHORA,
      ...cambios,
    });

  probarCasos(
    [...PERSONAS, insertar('Rol', { id: 2, nombre: 'tutor' })],
    [
      { nombre: 'solicitud pendiente', sentencia: solicitud() },
      {
        nombre: 'dos solicitudes pendientes iguales',
        rechaza: 'uq_solicitud_rol_pendiente',
        antes: [solicitud()],
        sentencia: solicitud(),
      },
      {
        nombre: 'solicitud pendiente con revisor',
        rechaza: 'ck_solicitud_rol_revision',
        sentencia: solicitud({ revisado_por: ADMINISTRADOR, fecha_revision: AHORA }),
      },
      {
        nombre: 'solicitud aprobada sin revisor',
        rechaza: 'ck_solicitud_rol_revision',
        sentencia: solicitud({ estado: 'aprobada', fecha_revision: AHORA }),
      },
      {
        nombre: 'solicitud aprobada con revisor y fecha',
        sentencia: solicitud({
          estado: 'aprobada',
          revisado_por: ADMINISTRADOR,
          fecha_revision: AHORA,
        }),
      },
    ],
  );
});

describe('ParticipacionInvestigacion (RF-51)', () => {
  probarCasos(PERSONAS, [
    {
      nombre: 'estudiante en la muestra sin fecha de inclusión',
      rechaza: 'ck_participacion_inclusion',
      sentencia: participacion({ fecha_inclusion: null }),
    },
    { nombre: 'estudiante en la muestra con fecha', sentencia: participacion() },
    {
      nombre: 'estudiante fuera de la muestra',
      sentencia: participacion({ incluido_muestra: false, fecha_inclusion: null }),
    },
  ]);
});

describe('SolicitudSupresion (RF-52)', () => {
  const solicitud = (cambios: Record<string, unknown> = {}) =>
    insertar('SolicitudSupresion', {
      usuario_id: ESTUDIANTE,
      solicitante: 'titular',
      fecha_solicitud: AHORA,
      fecha_limite: '2026-02-05',
      estado: 'pendiente',
      ...cambios,
    });

  probarCasos(PERSONAS, [
    { nombre: 'solicitud pendiente', sentencia: solicitud() },
    {
      nombre: 'solicitud completada sin acción',
      rechaza: 'ck_supresion_estado',
      sentencia: solicitud({
        estado: 'completada',
        ejecutado_por: ADMINISTRADOR,
        fecha_ejecucion: AHORA,
      }),
    },
    {
      nombre: 'solicitud pendiente con ejecutor',
      rechaza: 'ck_supresion_estado',
      sentencia: solicitud({ ejecutado_por: ADMINISTRADOR }),
    },
    {
      nombre: 'solicitud completada con acción, ejecutor y fecha',
      sentencia: solicitud({
        estado: 'completada',
        accion_aplicada: 'anonimizacion',
        ejecutado_por: ADMINISTRADOR,
        fecha_ejecucion: AHORA,
      }),
    },
  ]);
});

describe('PreferenciaEstudiante y VinculoTutorEstudiante', () => {
  const preferencia = (cambios: Record<string, unknown>) =>
    insertar('PreferenciaEstudiante', {
      usuario_id: ESTUDIANTE,
      actualizado_en: AHORA,
      ...cambios,
    });

  probarCasos(
    [...PERSONAS, ...CONTENIDO],
    [
      {
        nombre: 'preferencia con grupo principal (RN-23)',
        sentencia: preferencia({ grupo_principal_id: id(1) }),
      },
      {
        nombre: 'grupo principal inexistente',
        rechaza: 'PreferenciaEstudiante_grupo_principal_id_fkey',
        sentencia: preferencia({ grupo_principal_id: id(77) }),
      },
      {
        nombre: 'escala de texto mayor que 400 %',
        rechaza: 'ck_preferencia_escala_texto',
        sentencia: preferencia({ escala_texto: 401 }),
      },
      {
        nombre: 'tutor vinculado consigo mismo',
        rechaza: 'ck_vinculo_personas_distintas',
        sentencia: insertar('VinculoTutorEstudiante', {
          tutor_id: TUTOR,
          estudiante_id: TUTOR,
          fecha_asignacion: AHORA,
        }),
      },
    ],
  );
});
