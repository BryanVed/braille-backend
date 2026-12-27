-- Un tutor no tiene dos grupos con el mismo nombre (RF-31). Con un lector de pantalla sonarían igual.
-- Escrita a mano: Prisma no expresa un índice sobre una expresión. Solo agrega: si ya hubiera dos nombres
-- iguales, se detiene sin cambiar nada.
--
-- No distingue las mayúsculas, los espacios de más ni la forma Unicode de una tilde. Las tildes sí
-- distinguen. La intercalación va escrita porque, sin ella, lower() depende de cómo se creó la base: con
-- «C» no cambia «Á» ni «Ñ». `pg_c_utf8` viene incluida desde PostgreSQL 17 y no depende del sistema operativo.
CREATE UNIQUE INDEX "uq_grupo_tutor_nombre" ON "Grupo" (
  tutor_id,
  btrim(regexp_replace(lower(normalize(nombre COLLATE "pg_c_utf8", NFC)), '\s+', ' ', 'g'))
);
