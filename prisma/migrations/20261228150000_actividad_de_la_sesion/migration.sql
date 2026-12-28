-- Cómo termina una práctica que nadie cerró (RF-39a, RN-47). El sitio informa la actividad cada 5 minutos y,
-- tras una hora sin ninguna, la última es la hora de fin. Escrita a mano: las sesiones que ya existan quedan
-- con la última actividad igual a su inicio. No borra ni cambia otros datos.
ALTER TABLE "SesionPractica"
  ADD COLUMN "ultima_actividad_en" TIMESTAMPTZ(6),
  ADD COLUMN "fin_estimado" BOOLEAN NOT NULL DEFAULT false;

UPDATE "SesionPractica" SET ultima_actividad_en = fecha_inicio;

ALTER TABLE "SesionPractica" ALTER COLUMN "ultima_actividad_en" SET NOT NULL;

ALTER TABLE "SesionPractica" ADD CONSTRAINT ck_sesion_actividad CHECK (ultima_actividad_en >= fecha_inicio);
ALTER TABLE "SesionPractica" ADD CONSTRAINT ck_sesion_fin_estimado CHECK (NOT fin_estimado OR fecha_fin IS NOT NULL);
