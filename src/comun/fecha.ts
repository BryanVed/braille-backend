const DIA_EN_BOGOTA = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Bogota',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** El día en Colombia, como `2026-03-10`. */
export const diaEnBogota = (ahora = new Date()): string => DIA_EN_BOGOTA.format(ahora);

/** El día en Colombia, como lo entrega Prisma en una columna `DATE`: a medianoche UTC. */
export const hoyEnBogota = (ahora = new Date()): Date => new Date(diaEnBogota(ahora));

/** El instante en que empieza un día en Colombia, que no cambia de hora en el año. */
export const inicioDelDiaEnBogota = (dia: string): Date => new Date(`${dia}T00:00:00-05:00`);
