import { describe, expect, it } from 'vitest';

import { centerOn, foldText, searchPins } from './mapSearch';

const pins = [
  { id: '1', title: 'Grand Port', note: 'Lieux/Grand Port.md' },
  { id: '2', title: 'Port-Réal', note: 'Lieux/Port-Réal.md' },
  { id: '3', title: 'Aéroport', note: 'Lieux/Aéroport.md' },
  { id: '4', title: 'Forêt', label: 'Bois sombre', note: 'Lieux/Forêt.md' },
];

describe('recherche d’épingles', () => {
  it('ignore accents et casse, classe le début du nom en premier', () => {
    expect(foldText(' Réal ')).toBe('real');
    expect(searchPins(pins, 'port').map((p) => p.id)).toEqual(['2', '1', '3']);
    expect(searchPins(pins, 'REAL').map((p) => p.id)).toEqual(['2']);
    expect(searchPins(pins, 'sombre').map((p) => p.id)).toEqual(['4']);
    expect(searchPins(pins, '  ')).toEqual([]);
    expect(searchPins(pins, 'port', 1).length).toBe(1);
  });
  it('centre la vue sur un point, avec un zoom minimal', () => {
    const v = centerOn({ tx: 0, ty: 0, s: 0.1 }, 8000, 6000, 1000, 800, 0.5, 0.5, 0.4);
    expect(v).toEqual({ s: 0.4, tx: 500 - 1600, ty: 400 - 1200 });
  });
});
