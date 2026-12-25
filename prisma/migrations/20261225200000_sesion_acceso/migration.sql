-- Sesión de acceso (ADR-0021, modelo relacional v2.2). Solo agrega: no toca tablas ni datos existentes.

-- CreateEnum
CREATE TYPE "MedioAcceso" AS ENUM ('contrasena', 'codigo');

-- CreateTable
CREATE TABLE "SesionAcceso" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "token_hash" VARCHAR(64) NOT NULL,
    "usuario_id" UUID NOT NULL,
    "medio" "MedioAcceso" NOT NULL,
    "creada_en" TIMESTAMPTZ(6) NOT NULL,
    "ultima_actividad_en" TIMESTAMPTZ(6) NOT NULL,
    "vence_en" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "SesionAcceso_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SesionAcceso_token_hash_key" ON "SesionAcceso"("token_hash");

-- CreateIndex
CREATE INDEX "SesionAcceso_usuario_id_idx" ON "SesionAcceso"("usuario_id");

-- AddForeignKey
ALTER TABLE "SesionAcceso" ADD CONSTRAINT "SesionAcceso_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "Usuario"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Escrita a mano: Prisma no expresa los CHECK.
ALTER TABLE "SesionAcceso" ADD CONSTRAINT ck_sesion_acceso_fechas CHECK (
  vence_en > creada_en AND ultima_actividad_en >= creada_en
);
