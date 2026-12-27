import { diaEnBogota, hoyEnBogota, inicioDelDiaEnBogota } from './fecha.js';

describe('hoyEnBogota', () => {
  it.each([
    ['2026-03-10T04:59:59Z', '2026-03-09'],
    ['2026-03-10T05:00:00Z', '2026-03-10'],
    ['2027-01-01T04:59:59Z', '2026-12-31'],
  ])('a las %s es %s', (instante, dia) => {
    expect(hoyEnBogota(new Date(instante))).toEqual(new Date(`${dia}T00:00:00Z`));
    expect(diaEnBogota(new Date(instante))).toBe(dia);
  });
});

it('un día empieza a medianoche en Bogotá', () => {
  const inicio = inicioDelDiaEnBogota('2026-03-10');

  expect(inicio).toEqual(new Date('2026-03-10T05:00:00Z'));
  expect(diaEnBogota(inicio)).toBe('2026-03-10');
  expect(diaEnBogota(new Date(inicio.getTime() - 1))).toBe('2026-03-09');
});
