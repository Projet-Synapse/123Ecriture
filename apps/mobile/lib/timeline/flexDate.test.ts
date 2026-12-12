import { describe, expect, it } from 'vitest';

import { formatFlexDate, parseFlexDate, parseFlexRange, tToYmd, ymdToT } from './flexDate';

const P = (v: unknown) => parseFlexDate(v);

describe('parseFlexDate', () => {
  it('années, mois, jours (ISO, nombre, Date YAML)', () => {
    expect(P('1200')).toMatchObject({ start: 1200, end: 1201, precision: 'year', approx: false });
    expect(P(1200)).toMatchObject({ start: 1200, precision: 'year' });
    expect(P('1200-05')).toMatchObject({ precision: 'month', start: ymdToT(1200, 5, 1), end: ymdToT(1200, 6, 1) });
    expect(P('1200-05-14')).toMatchObject({ precision: 'day', start: ymdToT(1200, 5, 14) });
    expect(P(new Date(Date.UTC(1200, 4, 14)))).toMatchObject({ precision: 'day', start: ymdToT(1200, 5, 14) });
    expect(P('1200-05-14T00:00:00.000Z')).toMatchObject({ precision: 'day', start: ymdToT(1200, 5, 14) });
    expect(P('1200-12')!.end).toBe(1201);
  });
  it('formats français', () => {
    expect(P('14/05/1200')!.start).toBe(ymdToT(1200, 5, 14));
    expect(P('05/1200')).toMatchObject({ precision: 'month' });
    expect(P('14 mai 1200')!.start).toBe(ymdToT(1200, 5, 14));
    expect(P('1er Février 1200')!.start).toBe(ymdToT(1200, 2, 1));
    expect(P('août 1914')).toMatchObject({ precision: 'month', start: ymdToT(1914, 8, 1) });
  });
  it('approximatif', () => {
    for (const s of ['vers 1200', '~1200', 'env. 1200', 'circa 1200', '1200 ?', 'Vers 1200']) expect(P(s)).toMatchObject({ start: 1200, approx: true });
  });
  it('avant notre ère (astronomique : 1 av. J.-C. = 0)', () => {
    expect(P('-500')!.start).toBe(-499);
    expect(P(-500)!.start).toBe(-499);
    expect(P('500 av. J.-C.')!.start).toBe(-499);
    expect(P('500 av J-C')!.start).toBe(-499);
    expect(P('500 BC')!.start).toBe(-499);
    expect(P('vers 500 av. J.-C.')).toMatchObject({ start: -499, approx: true });
    expect(formatFlexDate(P('500 av. J.-C.')!)).toBe('500 av. J.-C.');
  });
  it('décennies, siècles, millénaires', () => {
    expect(P('années 1920')).toMatchObject({ start: 1920, end: 1930, precision: 'decade' });
    expect(P('1920s')).toMatchObject({ start: 1920, end: 1930 });
    expect(P('XIIe siècle')).toMatchObject({ start: 1101, end: 1201, precision: 'century' });
    expect(P('12e siècle')).toMatchObject({ start: 1101, end: 1201 });
    expect(P('1er siècle')).toMatchObject({ start: 1, end: 101 });
    expect(P('IIe millénaire')).toMatchObject({ start: 1001, end: 2001 });
    expect(P('Ve siècle av. J.-C.')).toMatchObject({ start: -499, end: -399 });
    expect(formatFlexDate(P('XIIe siècle')!)).toBe('XIIe siècle');
  });
  it('refuse le reste sans lever', () => {
    for (const v of ['', 'demain', '1200-13', '1200-02-30', null, undefined, {}, [], NaN, 'mai']) expect(P(v)).toBeNull();
    expect(P('2024-02-29')).not.toBeNull();
    expect(P('2023-02-29')).toBeNull();
  });
});

describe('parseFlexRange', () => {
  it('périodes', () => {
    expect(parseFlexRange('1200–1250')).toMatchObject({ from: { start: 1200 }, to: { start: 1250, end: 1251 } });
    expect(parseFlexRange('1200-1250')).toMatchObject({ from: { start: 1200 }, to: { start: 1250 } });
    expect(parseFlexRange('1200 - 1250')!.to!.start).toBe(1250);
    expect(parseFlexRange('1200..1250')!.to!.start).toBe(1250);
    expect(parseFlexRange('de 1200 à 1250')!.to!.start).toBe(1250);
    expect(parseFlexRange('vers 1200 – 1250')).toMatchObject({ from: { approx: true }, to: { approx: false } });
    expect(parseFlexRange('500 - 400 av. J.-C.')).toMatchObject({ from: { start: -499 }, to: { start: -399 } });
  });
  it('une date seule reste une date ; 1200-05 n’est pas une période', () => {
    expect(parseFlexRange('1200-05')).toMatchObject({ from: { precision: 'month' }, to: null });
    expect(parseFlexRange(1200)).toMatchObject({ to: null });
    expect(parseFlexRange('1250–1200')).toBeNull();
  });
});

describe('calendrier', () => {
  it('aller-retour', () => {
    for (const [y, m, d] of [[1200, 5, 14], [2024, 12, 31], [-499, 1, 1], [2000, 2, 29]]) expect(tToYmd(ymdToT(y, m, d) + 1e-9)).toEqual({ y, m, d });
  });
});
