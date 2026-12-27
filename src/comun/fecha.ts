const DIA_EN_BOGOTA = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Bogota',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** El día en Colombia, como lo entrega Prisma en una columna `DATE`: a medianoche UTC. */
export const hoyEnBogota = (ahora = new Date()): Date => new Date(DIA_EN_BOGOTA.format(ahora));
