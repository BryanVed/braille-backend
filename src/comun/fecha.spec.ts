import { hoyEnBogota } from './fecha.js';

describe('hoyEnBogota', () => {
  it.each([
    ['2026-03-10T04:59:59Z', '2026-03-09'],
    ['2026-03-10T05:00:00Z', '2026-03-10'],
    ['2027-01-01T04:59:59Z', '2026-12-31'],
  ])('a las %s es %s', (instante, dia) => {
    expect(hoyEnBogota(new Date(instante))).toEqual(new Date(`${dia}T00:00:00Z`));
  });
});
