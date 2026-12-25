-- Modelo relacional v2.1. Reemplaza el borrador v0.1 (tablas usuarios e intentos).

-- El borrador v0.1 no se convierte: se retira. Si tiene datos, la migración se detiene.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "usuarios") OR EXISTS (SELECT 1 FROM "intentos") THEN
    RAISE EXCEPTION 'Hay datos en el esquema v0.1: respaldar y vaciar antes de migrar';
  END IF;
END $$;
DROP TABLE "intentos";
DROP TABLE "usuarios";
DROP TYPE "Rol";
DROP TYPE "ModoIntento";
DROP TYPE "ResultadoIntento";

-- CreateEnum
CREATE TYPE "EstadoCuenta" AS ENUM ('preregistro_menor', 'pendiente_aprobacion', 'activa', 'eliminada_o_anonimizada');

-- CreateEnum
CREATE TYPE "EstadoSolicitudRol" AS ENUM ('pendiente', 'aprobada', 'rechazada');

-- CreateEnum
CREATE TYPE "PropositoToken" AS ENUM ('recuperar_contrasena', 'recuperar_codigo');

-- CreateEnum
CREATE TYPE "ModoNarracion" AS ENUM ('lector_pantalla', 'voz_sitio');

-- CreateEnum
CREATE TYPE "ModoEscritura" AS ENUM ('formacion', 'simultaneo');

-- CreateEnum
CREATE TYPE "Orientacion" AS ENUM ('pizarra', 'directa');

-- CreateEnum
CREATE TYPE "TipoAutorizacion" AS ENUM ('terminos_uso', 'tratamiento_datos', 'datos_sensibles', 'consentimiento_investigacion', 'asentimiento_menor');

-- CreateEnum
CREATE TYPE "Otorgante" AS ENUM ('titular', 'acudiente');

-- CreateEnum
CREATE TYPE "MotivoCierre" AS ENUM ('retiro', 'reemplazo');

-- CreateEnum
CREATE TYPE "EstadoSupresion" AS ENUM ('pendiente', 'completada');

-- CreateEnum
CREATE TYPE "AccionSupresion" AS ENUM ('eliminacion', 'anonimizacion');

-- CreateEnum
CREATE TYPE "TipoModulo" AS ENUM ('cajetin', 'nucleo', 'complementario', 'propio');

-- CreateEnum
CREATE TYPE "TipoSimbolo" AS ENUM ('punto', 'letra_nucleo', 'signo_complementario');

-- CreateEnum
CREATE TYPE "EstadoHabilitacion" AS ENUM ('vigente', 'consumida', 'cancelada', 'vencida');

-- CreateEnum
CREATE TYPE "TipoSesion" AS ENUM ('guiada', 'autonoma');

-- CreateEnum
CREATE TYPE "FinalidadSesion" AS ENUM ('ordinaria', 'investigacion', 'prueba');

-- CreateEnum
CREATE TYPE "Fase" AS ENUM ('lectura', 'escritura');

-- CreateEnum
CREATE TYPE "EstadoProgreso" AS ENUM ('en_curso', 'aprobado');

-- CreateEnum
CREATE TYPE "TipoActividad" AS ENUM ('identificacion_punto', 'dictado_punto', 'reconocimiento_signo', 'escritura_signo');

-- CreateEnum
CREATE TYPE "ResultadoIntento" AS ENUM ('acierto', 'error', 'espejo', 'faltante', 'sobrante', 'mixto');

-- CreateEnum
CREATE TYPE "OrigenEntrada" AS ENUM ('botones', 'teclado');

-- CreateTable
CREATE TABLE "Usuario" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "nombre_o_seudonimo" VARCHAR(100) NOT NULL,
    "seudonimo_investigacion" VARCHAR(30),
    "correo" VARCHAR(254),
    "contrasena_hash" VARCHAR(255),
    "codigo_acceso_hash" VARCHAR(255),
    "intentos_fallidos_codigo" SMALLINT NOT NULL DEFAULT 0,
    "bloqueado_hasta" TIMESTAMPTZ(6),
    "es_menor_edad" BOOLEAN NOT NULL,
    "edad_declarada" SMALLINT,
    "es_autoregistro" BOOLEAN NOT NULL DEFAULT false,
    "es_cuenta_prueba" BOOLEAN NOT NULL DEFAULT false,
    "estado_cuenta" "EstadoCuenta" NOT NULL,
    "creado_por" UUID,
    "fecha_registro" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Usuario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Rol" (
    "id" SMALLINT NOT NULL,
    "nombre" VARCHAR(20) NOT NULL,

    CONSTRAINT "Rol_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UsuarioRol" (
    "usuario_id" UUID NOT NULL,
    "rol_id" SMALLINT NOT NULL,
    "fecha_asignacion" TIMESTAMPTZ(6) NOT NULL,
    "asignado_por" UUID,

    CONSTRAINT "UsuarioRol_pkey" PRIMARY KEY ("usuario_id","rol_id")
);

-- CreateTable
CREATE TABLE "SolicitudRol" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "usuario_id" UUID NOT NULL,
    "rol_id" SMALLINT NOT NULL,
    "estado" "EstadoSolicitudRol" NOT NULL,
    "revisado_por" UUID,
    "fecha_solicitud" TIMESTAMPTZ(6) NOT NULL,
    "fecha_revision" TIMESTAMPTZ(6),

    CONSTRAINT "SolicitudRol_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TokenRecuperacion" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "usuario_id" UUID NOT NULL,
    "proposito" "PropositoToken" NOT NULL,
    "token_hash" VARCHAR(255) NOT NULL,
    "expira_en" TIMESTAMPTZ(6) NOT NULL,
    "usado_en" TIMESTAMPTZ(6),
    "creado_en" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "TokenRecuperacion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PreferenciaEstudiante" (
    "usuario_id" UUID NOT NULL,
    "modo_narracion" "ModoNarracion",
    "modo_escritura" "ModoEscritura" NOT NULL DEFAULT 'formacion',
    "orientacion_botones" "Orientacion" NOT NULL DEFAULT 'pizarra',
    "tiempo_cierre_s" SMALLINT NOT NULL DEFAULT 3,
    "anunciar_punto" BOOLEAN NOT NULL DEFAULT true,
    "alto_contraste" BOOLEAN NOT NULL DEFAULT false,
    "escala_texto" SMALLINT NOT NULL DEFAULT 100,
    "celda_ampliable" BOOLEAN NOT NULL DEFAULT false,
    "mostrar_letra_tinta" BOOLEAN NOT NULL DEFAULT false,
    "grupo_principal_id" UUID,
    "actualizado_en" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "PreferenciaEstudiante_pkey" PRIMARY KEY ("usuario_id")
);

-- CreateTable
CREATE TABLE "RegistroAutorizacion" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "usuario_id" UUID NOT NULL,
    "tipo" "TipoAutorizacion" NOT NULL,
    "otorgado_por" "Otorgante" NOT NULL,
    "version_formato" VARCHAR(20) NOT NULL,
    "fecha_otorgamiento" TIMESTAMPTZ(6) NOT NULL,
    "vigente_hasta" DATE,
    "fecha_retiro" TIMESTAMPTZ(6),
    "motivo_cierre" "MotivoCierre",
    "registrado_por" UUID,
    "observaciones" TEXT,

    CONSTRAINT "RegistroAutorizacion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ParticipacionInvestigacion" (
    "usuario_id" UUID NOT NULL,
    "incluido_muestra" BOOLEAN NOT NULL,
    "fecha_inclusion" TIMESTAMPTZ(6),
    "fecha_retiro_muestra" TIMESTAMPTZ(6),
    "registrado_por" UUID NOT NULL,

    CONSTRAINT "ParticipacionInvestigacion_pkey" PRIMARY KEY ("usuario_id")
);

-- CreateTable
CREATE TABLE "SolicitudSupresion" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "usuario_id" UUID NOT NULL,
    "solicitante" "Otorgante" NOT NULL,
    "fecha_solicitud" TIMESTAMPTZ(6) NOT NULL,
    "fecha_limite" DATE NOT NULL,
    "estado" "EstadoSupresion" NOT NULL,
    "accion_aplicada" "AccionSupresion",
    "ejecutado_por" UUID,
    "fecha_ejecucion" TIMESTAMPTZ(6),

    CONSTRAINT "SolicitudSupresion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Grupo" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "nombre" VARCHAR(100) NOT NULL,
    "tutor_id" UUID NOT NULL,
    "metodologia_id" UUID NOT NULL,
    "fecha_creacion" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Grupo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MiembroGrupo" (
    "grupo_id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "fecha_ingreso" TIMESTAMPTZ(6) NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "MiembroGrupo_pkey" PRIMARY KEY ("grupo_id","usuario_id")
);

-- CreateTable
CREATE TABLE "AsignacionModulo" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "modulo_id" UUID NOT NULL,
    "grupo_id" UUID,
    "usuario_id" UUID,
    "asignado_por" UUID NOT NULL,
    "orden" SMALLINT NOT NULL,
    "fecha_asignacion" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "AsignacionModulo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VinculoTutorEstudiante" (
    "tutor_id" UUID NOT NULL,
    "estudiante_id" UUID NOT NULL,
    "fecha_asignacion" TIMESTAMPTZ(6) NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "VinculoTutorEstudiante_pkey" PRIMARY KEY ("tutor_id","estudiante_id")
);

-- CreateTable
CREATE TABLE "Metodologia" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "nombre" VARCHAR(100) NOT NULL,
    "fuente" VARCHAR(255) NOT NULL,
    "descripcion" TEXT,
    "es_predeterminada" BOOLEAN NOT NULL,

    CONSTRAINT "Metodologia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Modulo" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "metodologia_id" UUID,
    "codigo" VARCHAR(10),
    "nombre" VARCHAR(100) NOT NULL,
    "descripcion" TEXT,
    "orden" SMALLINT NOT NULL,
    "tipo_modulo" "TipoModulo" NOT NULL,
    "es_predefinido" BOOLEAN NOT NULL,
    "origen_modulo_id" UUID,
    "creado_por" UUID,

    CONSTRAINT "Modulo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SimboloBraille" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "caracter" VARCHAR(10) NOT NULL,
    "nombre_hablado" VARCHAR(50) NOT NULL,
    "tipo" "TipoSimbolo" NOT NULL,
    "mascara" SMALLINT NOT NULL,
    "descripcion_forma" TEXT,

    CONSTRAINT "SimboloBraille_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModuloSimbolo" (
    "modulo_id" UUID NOT NULL,
    "simbolo_id" UUID NOT NULL,
    "bloque" SMALLINT NOT NULL DEFAULT 1,
    "orden" SMALLINT NOT NULL,

    CONSTRAINT "ModuloSimbolo_pkey" PRIMARY KEY ("modulo_id","simbolo_id")
);

-- CreateTable
CREATE TABLE "HabilitacionInvestigacionAutonoma" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "estudiante_id" UUID NOT NULL,
    "habilitada_por" UUID NOT NULL,
    "fecha_jornada" DATE NOT NULL,
    "estado" "EstadoHabilitacion" NOT NULL,
    "creada_en" TIMESTAMPTZ(6) NOT NULL,
    "consumida_en" TIMESTAMPTZ(6),
    "cancelada_en" TIMESTAMPTZ(6),

    CONSTRAINT "HabilitacionInvestigacionAutonoma_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SesionPractica" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "codigo_sesion" VARCHAR(12) NOT NULL,
    "estudiante_id" UUID NOT NULL,
    "tipo" "TipoSesion" NOT NULL,
    "finalidad" "FinalidadSesion" NOT NULL DEFAULT 'ordinaria',
    "abierta_por" UUID NOT NULL,
    "tutor_acompanante_id" UUID,
    "habilitacion_autonoma_id" UUID,
    "metodologia_id" UUID NOT NULL,
    "grupo_id" UUID,
    "modo_narracion_sesion" "ModoNarracion" NOT NULL,
    "tiempo_cierre_s" SMALLINT,
    "desconexiones" SMALLINT NOT NULL DEFAULT 0,
    "fecha_inicio" TIMESTAMPTZ(6) NOT NULL,
    "fecha_fin" TIMESTAMPTZ(6),

    CONSTRAINT "SesionPractica_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepeticionSesion" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "sesion_id" UUID NOT NULL,
    "modulo_id" UUID NOT NULL,
    "simbolo_id" UUID NOT NULL,
    "tiempo_desde_inicio_ms" INTEGER NOT NULL,
    "registrado_en" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "RepeticionSesion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProgresoModulo" (
    "usuario_id" UUID NOT NULL,
    "modulo_id" UUID NOT NULL,
    "fase" "Fase" NOT NULL,
    "estado" "EstadoProgreso" NOT NULL,
    "fecha_inicio" TIMESTAMPTZ(6) NOT NULL,
    "fecha_aprobacion" TIMESTAMPTZ(6),
    "sesion_aprobacion_id" UUID,

    CONSTRAINT "ProgresoModulo_pkey" PRIMARY KEY ("usuario_id","modulo_id","fase")
);

-- CreateTable
CREATE TABLE "ProgresoSignoModulo" (
    "usuario_id" UUID NOT NULL,
    "modulo_id" UUID NOT NULL,
    "simbolo_id" UUID NOT NULL,
    "presentado" BOOLEAN NOT NULL DEFAULT false,
    "primera_presentacion_en" TIMESTAMPTZ(6),
    "acertado_escritura" BOOLEAN NOT NULL DEFAULT false,
    "pendiente_repaso" BOOLEAN NOT NULL DEFAULT false,
    "actualizado_en" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ProgresoSignoModulo_pkey" PRIMARY KEY ("usuario_id","modulo_id","simbolo_id")
);

-- CreateTable
CREATE TABLE "Intento" (
    "id" UUID NOT NULL,
    "estudiante_id" UUID NOT NULL,
    "sesion_id" UUID NOT NULL,
    "modulo_id" UUID NOT NULL,
    "tipo_actividad" "TipoActividad" NOT NULL,
    "simbolo_esperado_id" UUID NOT NULL,
    "mascara_esperada" SMALLINT NOT NULL,
    "simbolo_elegido_id" UUID,
    "mascara_respuesta" SMALLINT,
    "resultado" "ResultadoIntento" NOT NULL,
    "origen_entrada" "OrigenEntrada",
    "orientacion_efectiva" "Orientacion",
    "modo_escritura" "ModoEscritura",
    "tiempo_cierre_s" SMALLINT,
    "tiempo_desde_inicio_ms" INTEGER NOT NULL,
    "duracion_respuesta_ms" INTEGER NOT NULL,
    "realizado_en" TIMESTAMPTZ(6) NOT NULL,
    "recibido_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Intento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Usuario_seudonimo_investigacion_key" ON "Usuario"("seudonimo_investigacion");

-- CreateIndex
CREATE UNIQUE INDEX "Usuario_correo_key" ON "Usuario"("correo");

-- CreateIndex
CREATE UNIQUE INDEX "Rol_nombre_key" ON "Rol"("nombre");

-- CreateIndex
CREATE UNIQUE INDEX "TokenRecuperacion_token_hash_key" ON "TokenRecuperacion"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "uq_asignacion_grupo_modulo" ON "AsignacionModulo"("grupo_id", "modulo_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_asignacion_usuario_modulo" ON "AsignacionModulo"("usuario_id", "modulo_id");

-- CreateIndex
CREATE UNIQUE INDEX "Metodologia_nombre_key" ON "Metodologia"("nombre");

-- CreateIndex
CREATE UNIQUE INDEX "Modulo_codigo_key" ON "Modulo"("codigo");

-- CreateIndex
CREATE UNIQUE INDEX "SimboloBraille_caracter_key" ON "SimboloBraille"("caracter");

-- CreateIndex
CREATE UNIQUE INDEX "ModuloSimbolo_modulo_id_bloque_orden_key" ON "ModuloSimbolo"("modulo_id", "bloque", "orden");

-- CreateIndex
CREATE UNIQUE INDEX "SesionPractica_codigo_sesion_key" ON "SesionPractica"("codigo_sesion");

-- CreateIndex
CREATE UNIQUE INDEX "SesionPractica_habilitacion_autonoma_id_key" ON "SesionPractica"("habilitacion_autonoma_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_sesion_estudiante" ON "SesionPractica"("id", "estudiante_id");

-- CreateIndex
CREATE INDEX "Intento_estudiante_id_realizado_en_idx" ON "Intento"("estudiante_id", "realizado_en");

-- CreateIndex
CREATE INDEX "Intento_sesion_id_idx" ON "Intento"("sesion_id");

-- AddForeignKey
ALTER TABLE "Usuario" ADD CONSTRAINT "Usuario_creado_por_fkey" FOREIGN KEY ("creado_por") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "UsuarioRol" ADD CONSTRAINT "UsuarioRol_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "UsuarioRol" ADD CONSTRAINT "UsuarioRol_rol_id_fkey" FOREIGN KEY ("rol_id") REFERENCES "Rol"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "UsuarioRol" ADD CONSTRAINT "UsuarioRol_asignado_por_fkey" FOREIGN KEY ("asignado_por") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SolicitudRol" ADD CONSTRAINT "SolicitudRol_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SolicitudRol" ADD CONSTRAINT "SolicitudRol_rol_id_fkey" FOREIGN KEY ("rol_id") REFERENCES "Rol"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SolicitudRol" ADD CONSTRAINT "SolicitudRol_revisado_por_fkey" FOREIGN KEY ("revisado_por") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "TokenRecuperacion" ADD CONSTRAINT "TokenRecuperacion_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PreferenciaEstudiante" ADD CONSTRAINT "PreferenciaEstudiante_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PreferenciaEstudiante" ADD CONSTRAINT "PreferenciaEstudiante_grupo_principal_id_fkey" FOREIGN KEY ("grupo_principal_id") REFERENCES "Grupo"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RegistroAutorizacion" ADD CONSTRAINT "RegistroAutorizacion_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RegistroAutorizacion" ADD CONSTRAINT "RegistroAutorizacion_registrado_por_fkey" FOREIGN KEY ("registrado_por") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ParticipacionInvestigacion" ADD CONSTRAINT "ParticipacionInvestigacion_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ParticipacionInvestigacion" ADD CONSTRAINT "ParticipacionInvestigacion_registrado_por_fkey" FOREIGN KEY ("registrado_por") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SolicitudSupresion" ADD CONSTRAINT "SolicitudSupresion_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SolicitudSupresion" ADD CONSTRAINT "SolicitudSupresion_ejecutado_por_fkey" FOREIGN KEY ("ejecutado_por") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Grupo" ADD CONSTRAINT "Grupo_tutor_id_fkey" FOREIGN KEY ("tutor_id") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Grupo" ADD CONSTRAINT "Grupo_metodologia_id_fkey" FOREIGN KEY ("metodologia_id") REFERENCES "Metodologia"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "MiembroGrupo" ADD CONSTRAINT "MiembroGrupo_grupo_id_fkey" FOREIGN KEY ("grupo_id") REFERENCES "Grupo"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "MiembroGrupo" ADD CONSTRAINT "MiembroGrupo_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "AsignacionModulo" ADD CONSTRAINT "AsignacionModulo_modulo_id_fkey" FOREIGN KEY ("modulo_id") REFERENCES "Modulo"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "AsignacionModulo" ADD CONSTRAINT "AsignacionModulo_grupo_id_fkey" FOREIGN KEY ("grupo_id") REFERENCES "Grupo"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "AsignacionModulo" ADD CONSTRAINT "AsignacionModulo_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "AsignacionModulo" ADD CONSTRAINT "AsignacionModulo_asignado_por_fkey" FOREIGN KEY ("asignado_por") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "VinculoTutorEstudiante" ADD CONSTRAINT "VinculoTutorEstudiante_tutor_id_fkey" FOREIGN KEY ("tutor_id") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "VinculoTutorEstudiante" ADD CONSTRAINT "VinculoTutorEstudiante_estudiante_id_fkey" FOREIGN KEY ("estudiante_id") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Modulo" ADD CONSTRAINT "Modulo_metodologia_id_fkey" FOREIGN KEY ("metodologia_id") REFERENCES "Metodologia"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Modulo" ADD CONSTRAINT "Modulo_origen_modulo_id_fkey" FOREIGN KEY ("origen_modulo_id") REFERENCES "Modulo"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Modulo" ADD CONSTRAINT "Modulo_creado_por_fkey" FOREIGN KEY ("creado_por") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ModuloSimbolo" ADD CONSTRAINT "ModuloSimbolo_modulo_id_fkey" FOREIGN KEY ("modulo_id") REFERENCES "Modulo"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ModuloSimbolo" ADD CONSTRAINT "ModuloSimbolo_simbolo_id_fkey" FOREIGN KEY ("simbolo_id") REFERENCES "SimboloBraille"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "HabilitacionInvestigacionAutonoma" ADD CONSTRAINT "HabilitacionInvestigacionAutonoma_estudiante_id_fkey" FOREIGN KEY ("estudiante_id") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "HabilitacionInvestigacionAutonoma" ADD CONSTRAINT "HabilitacionInvestigacionAutonoma_habilitada_por_fkey" FOREIGN KEY ("habilitada_por") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SesionPractica" ADD CONSTRAINT "SesionPractica_estudiante_id_fkey" FOREIGN KEY ("estudiante_id") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SesionPractica" ADD CONSTRAINT "SesionPractica_abierta_por_fkey" FOREIGN KEY ("abierta_por") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SesionPractica" ADD CONSTRAINT "SesionPractica_tutor_acompanante_id_fkey" FOREIGN KEY ("tutor_acompanante_id") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SesionPractica" ADD CONSTRAINT "SesionPractica_habilitacion_autonoma_id_fkey" FOREIGN KEY ("habilitacion_autonoma_id") REFERENCES "HabilitacionInvestigacionAutonoma"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SesionPractica" ADD CONSTRAINT "SesionPractica_metodologia_id_fkey" FOREIGN KEY ("metodologia_id") REFERENCES "Metodologia"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SesionPractica" ADD CONSTRAINT "SesionPractica_grupo_id_fkey" FOREIGN KEY ("grupo_id") REFERENCES "Grupo"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RepeticionSesion" ADD CONSTRAINT "RepeticionSesion_sesion_id_fkey" FOREIGN KEY ("sesion_id") REFERENCES "SesionPractica"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RepeticionSesion" ADD CONSTRAINT "RepeticionSesion_modulo_id_fkey" FOREIGN KEY ("modulo_id") REFERENCES "Modulo"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RepeticionSesion" ADD CONSTRAINT "RepeticionSesion_simbolo_id_fkey" FOREIGN KEY ("simbolo_id") REFERENCES "SimboloBraille"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ProgresoModulo" ADD CONSTRAINT "ProgresoModulo_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ProgresoModulo" ADD CONSTRAINT "ProgresoModulo_modulo_id_fkey" FOREIGN KEY ("modulo_id") REFERENCES "Modulo"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ProgresoModulo" ADD CONSTRAINT "fk_progreso_sesion" FOREIGN KEY ("sesion_aprobacion_id", "usuario_id") REFERENCES "SesionPractica"("id", "estudiante_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ProgresoSignoModulo" ADD CONSTRAINT "ProgresoSignoModulo_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ProgresoSignoModulo" ADD CONSTRAINT "ProgresoSignoModulo_modulo_id_simbolo_id_fkey" FOREIGN KEY ("modulo_id", "simbolo_id") REFERENCES "ModuloSimbolo"("modulo_id", "simbolo_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Intento" ADD CONSTRAINT "Intento_estudiante_id_fkey" FOREIGN KEY ("estudiante_id") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Intento" ADD CONSTRAINT "fk_intento_sesion" FOREIGN KEY ("sesion_id", "estudiante_id") REFERENCES "SesionPractica"("id", "estudiante_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Intento" ADD CONSTRAINT "Intento_modulo_id_fkey" FOREIGN KEY ("modulo_id") REFERENCES "Modulo"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Intento" ADD CONSTRAINT "Intento_simbolo_esperado_id_fkey" FOREIGN KEY ("simbolo_esperado_id") REFERENCES "SimboloBraille"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Intento" ADD CONSTRAINT "Intento_simbolo_elegido_id_fkey" FOREIGN KEY ("simbolo_elegido_id") REFERENCES "SimboloBraille"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Índices únicos parciales
-- Un código de acceso identifica una sola cuenta (RF-30).
CREATE UNIQUE INDEX "uq_usuario_codigo_acceso" ON "Usuario" (codigo_acceso_hash)
  WHERE codigo_acceso_hash IS NOT NULL;
-- No hay dos solicitudes pendientes iguales (RF-43).
CREATE UNIQUE INDEX "uq_solicitud_rol_pendiente" ON "SolicitudRol" (usuario_id, rol_id)
  WHERE estado = 'pendiente';
-- Una sola autorización activa por persona y tipo.
CREATE UNIQUE INDEX "uq_autorizacion_activa" ON "RegistroAutorizacion" (usuario_id, tipo)
  WHERE fecha_retiro IS NULL;
-- Dos módulos del mismo destino no ocupan la misma posición.
CREATE UNIQUE INDEX "uq_asignacion_grupo_orden" ON "AsignacionModulo" (grupo_id, orden)
  WHERE grupo_id IS NOT NULL;
CREATE UNIQUE INDEX "uq_asignacion_usuario_orden" ON "AsignacionModulo" (usuario_id, orden)
  WHERE usuario_id IS NOT NULL;
-- Como máximo una metodología predeterminada (RF-32a).
CREATE UNIQUE INDEX "uq_metodologia_predeterminada" ON "Metodologia" (es_predeterminada)
  WHERE es_predeterminada;
-- La máscara es única entre letras y signos: el punto 1 y la letra a valen 1.
CREATE UNIQUE INDEX "uq_simbolo_mascara" ON "SimboloBraille" (mascara)
  WHERE tipo <> 'punto';
-- Una sesión de investigación autónoma por estudiante y jornada (RF-39a).
CREATE UNIQUE INDEX "uq_habilitacion_jornada" ON "HabilitacionInvestigacionAutonoma" (estudiante_id, fecha_jornada)
  WHERE estado IN ('vigente', 'consumida');
-- Una sola sesión abierta por estudiante.
CREATE UNIQUE INDEX "uq_sesion_abierta" ON "SesionPractica" (estudiante_id)
  WHERE fecha_fin IS NULL;

-- Restricciones CHECK
-- Un preregistro de menor no guarda nada que lo identifique ni le dé acceso (RF-27, RF-51).
ALTER TABLE "Usuario" ADD CONSTRAINT ck_usuario_preregistro_menor CHECK (
  estado_cuenta <> 'preregistro_menor'
  OR (es_menor_edad AND NOT es_autoregistro
      AND correo IS NULL AND contrasena_hash IS NULL AND codigo_acceso_hash IS NULL
      AND edad_declarada IS NULL AND seudonimo_investigacion IS NULL)
);
-- El autorregistro es solo para personas de 18 años o más (RF-38).
ALTER TABLE "Usuario" ADD CONSTRAINT ck_usuario_autoregistro_adulto CHECK (
  NOT es_autoregistro
  OR estado_cuenta = 'eliminada_o_anonimizada'
  OR (NOT es_menor_edad AND creado_por IS NULL
      AND edad_declarada IS NOT NULL AND edad_declarada >= 18)
);
-- La marca de menor y la edad declarada no se contradicen.
ALTER TABLE "Usuario" ADD CONSTRAINT ck_usuario_edad CHECK (
  edad_declarada IS NULL OR es_menor_edad = (edad_declarada < 18)
);
-- Una cuenta suprimida no conserva el nombre, otros datos personales ni credenciales (RF-52).
ALTER TABLE "Usuario" ADD CONSTRAINT ck_usuario_suprimido CHECK (
  estado_cuenta <> 'eliminada_o_anonimizada'
  OR (nombre_o_seudonimo = 'Cuenta suprimida'
      AND correo IS NULL AND contrasena_hash IS NULL AND codigo_acceso_hash IS NULL
      AND edad_declarada IS NULL AND seudonimo_investigacion IS NULL)
);
-- Una cuenta de prueba no es una persona autorregistrada ni entra en la muestra.
ALTER TABLE "Usuario" ADD CONSTRAINT ck_usuario_prueba CHECK (
  NOT es_cuenta_prueba
  OR (NOT es_autoregistro AND seudonimo_investigacion IS NULL)
);
ALTER TABLE "Usuario" ADD CONSTRAINT ck_usuario_intentos CHECK (intentos_fallidos_codigo >= 0);
ALTER TABLE "TokenRecuperacion" ADD CONSTRAINT ck_token_fechas CHECK (
  expira_en > creado_en AND (usado_en IS NULL OR usado_en >= creado_en)
);
-- El asentimiento lo da el propio menor.
ALTER TABLE "RegistroAutorizacion" ADD CONSTRAINT ck_autorizacion_asentimiento CHECK (
  tipo <> 'asentimiento_menor' OR otorgado_por = 'titular'
);
ALTER TABLE "RegistroAutorizacion" ADD CONSTRAINT ck_autorizacion_cierre CHECK (
  (fecha_retiro IS NULL) = (motivo_cierre IS NULL)
);
-- Un solo destino: un grupo o un estudiante.
ALTER TABLE "AsignacionModulo" ADD CONSTRAINT ck_asignacion_destino CHECK (num_nonnulls(grupo_id, usuario_id) = 1);
ALTER TABLE "Modulo" ADD CONSTRAINT ck_modulo_propio CHECK (
  (tipo_modulo = 'propio' AND NOT es_predefinido AND creado_por IS NOT NULL AND metodologia_id IS NULL)
  OR (tipo_modulo <> 'propio' AND es_predefinido AND creado_por IS NULL AND metodologia_id IS NOT NULL)
);
-- La autónoma la abre el estudiante y no lleva acompañante; la guiada la abre otra persona.
ALTER TABLE "SesionPractica" ADD CONSTRAINT ck_sesion_apertura CHECK (
  (tipo = 'autonoma' AND abierta_por = estudiante_id AND tutor_acompanante_id IS NULL)
  OR (tipo = 'guiada' AND abierta_por <> estudiante_id)
);
-- Solo la investigación autónoma consume una habilitación, y siempre la necesita.
ALTER TABLE "SesionPractica" ADD CONSTRAINT ck_sesion_habilitacion CHECK (
  (tipo = 'autonoma' AND finalidad = 'investigacion') = (habilitacion_autonoma_id IS NOT NULL)
);
-- Solo el administrador marca una prueba, al abrirla; por eso nunca es autónoma.
-- La API comprueba además que el estudiante sea una cuenta de prueba (RN-44).
ALTER TABLE "SesionPractica" ADD CONSTRAINT ck_sesion_prueba CHECK (finalidad <> 'prueba' OR tipo = 'guiada');
ALTER TABLE "SesionPractica" ADD CONSTRAINT ck_sesion_cierre CHECK (tiempo_cierre_s IS NULL OR tiempo_cierre_s BETWEEN 1 AND 30);
ALTER TABLE "SesionPractica" ADD CONSTRAINT ck_sesion_fechas CHECK (fecha_fin IS NULL OR fecha_fin >= fecha_inicio);
ALTER TABLE "ProgresoModulo" ADD CONSTRAINT ck_progreso_aprobacion CHECK (
  (estado = 'aprobado') = (fecha_aprobacion IS NOT NULL)
  AND (estado = 'aprobado') = (sesion_aprobacion_id IS NOT NULL)
);
ALTER TABLE "Intento" ADD CONSTRAINT ck_intento_mascaras CHECK (
  mascara_esperada BETWEEN 1 AND 63
  AND (mascara_respuesta IS NULL OR mascara_respuesta BETWEEN 1 AND 63)
);
ALTER TABLE "Intento" ADD CONSTRAINT ck_intento_campos CHECK (
  CASE tipo_actividad
    WHEN 'reconocimiento_signo' THEN
      simbolo_elegido_id IS NOT NULL AND mascara_respuesta IS NULL
      AND origen_entrada IS NULL AND orientacion_efectiva IS NULL
      AND modo_escritura IS NULL AND tiempo_cierre_s IS NULL
    WHEN 'escritura_signo' THEN
      simbolo_elegido_id IS NULL AND mascara_respuesta IS NOT NULL
      AND origen_entrada IS NOT NULL AND orientacion_efectiva IS NOT NULL
      AND modo_escritura IS NOT NULL
    ELSE -- identificacion_punto y dictado_punto
      simbolo_elegido_id IS NULL AND mascara_respuesta IS NOT NULL
      AND origen_entrada IS NOT NULL AND orientacion_efectiva IS NOT NULL
      AND modo_escritura IS NULL AND tiempo_cierre_s IS NULL
  END
);
ALTER TABLE "Intento" ADD CONSTRAINT ck_intento_resultado CHECK (
  CASE tipo_actividad
    WHEN 'reconocimiento_signo' THEN
      resultado IN ('acierto', 'error')
      AND (resultado = 'acierto') = (simbolo_elegido_id = simbolo_esperado_id)
    WHEN 'escritura_signo' THEN
      resultado <> 'error'
      AND (resultado = 'acierto') = (mascara_respuesta = mascara_esperada)
    ELSE
      resultado IN ('acierto', 'error')
      AND (resultado = 'acierto') = (mascara_respuesta = mascara_esperada)
  END
);
-- El teclado siempre es directo (RF-14).
ALTER TABLE "Intento" ADD CONSTRAINT ck_intento_teclado_directa CHECK (
  origen_entrada IS DISTINCT FROM 'teclado'
  OR orientacion_efectiva IS NOT DISTINCT FROM 'directa'
);
-- Los botones físicos no combinan pizarra y simultáneo (RF-12, RF-54).
ALTER TABLE "Intento" ADD CONSTRAINT ck_intento_botones_pizarra CHECK (
  NOT (origen_entrada IS NOT DISTINCT FROM 'botones'
       AND orientacion_efectiva IS NOT DISTINCT FROM 'pizarra'
       AND modo_escritura IS NOT DISTINCT FROM 'simultaneo')
);
-- En formación el tiempo de cierre es obligatorio; en los demás casos no existe (RF-11, RF-23).
ALTER TABLE "Intento" ADD CONSTRAINT ck_intento_cierre CHECK (
  CASE WHEN modo_escritura IS NOT DISTINCT FROM 'formacion'
    THEN tiempo_cierre_s IS NOT NULL AND tiempo_cierre_s BETWEEN 1 AND 30
    ELSE tiempo_cierre_s IS NULL
  END
);
ALTER TABLE "Intento" ADD CONSTRAINT ck_intento_tiempos CHECK (tiempo_desde_inicio_ms >= 0 AND duracion_respuesta_ms >= 0);
ALTER TABLE "PreferenciaEstudiante" ADD CONSTRAINT ck_preferencia_tiempo_cierre CHECK (tiempo_cierre_s BETWEEN 1 AND 30);
ALTER TABLE "PreferenciaEstudiante" ADD CONSTRAINT ck_preferencia_escala_texto CHECK (escala_texto BETWEEN 100 AND 400);
ALTER TABLE "VinculoTutorEstudiante" ADD CONSTRAINT ck_vinculo_personas_distintas CHECK (tutor_id <> estudiante_id);
ALTER TABLE "SimboloBraille" ADD CONSTRAINT ck_simbolo_mascara CHECK (mascara BETWEEN 1 AND 63);
-- Una solicitud pendiente no tiene revisor ni fecha; una resuelta tiene los dos (RF-43).
ALTER TABLE "SolicitudRol" ADD CONSTRAINT ck_solicitud_rol_revision CHECK (
  (estado = 'pendiente') = (revisado_por IS NULL)
  AND (estado = 'pendiente') = (fecha_revision IS NULL)
);
-- Estar en la muestra exige la fecha de inclusión (RF-51).
ALTER TABLE "ParticipacionInvestigacion" ADD CONSTRAINT ck_participacion_inclusion CHECK (NOT incluido_muestra OR fecha_inclusion IS NOT NULL);
-- Una supresión completada tiene acción, ejecutor y fecha; una pendiente, ninguno (RF-52).
ALTER TABLE "SolicitudSupresion" ADD CONSTRAINT ck_supresion_estado CHECK (
  (estado = 'completada') = (accion_aplicada IS NOT NULL)
  AND (estado = 'completada') = (ejecutado_por IS NOT NULL)
  AND (estado = 'completada') = (fecha_ejecucion IS NOT NULL)
);
-- Cada fecha de la habilitación existe solo en su estado (RF-39a).
ALTER TABLE "HabilitacionInvestigacionAutonoma" ADD CONSTRAINT ck_habilitacion_estado CHECK (
  (estado = 'consumida') = (consumida_en IS NOT NULL)
  AND (estado = 'cancelada') = (cancelada_en IS NOT NULL)
);
