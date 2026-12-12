import { describe, expect, it } from 'vitest';

import { labelWidth, placeLabels } from './mapLabels';
import { inkOn, mixHex, sanitizeHexColor, sanitizeIcon } from './mapStyle';
import { normalizeMapsFile, updatePin, type MapsFile } from './mapsFile';

describe('apparence des épingles', () => {
  it('normalise les champs facultatifs et retire les valeurs invalides', () => {
    const f = normalizeMapsFile({ version: 1, maps: [{ id: 'm', name: 'M', image: 'a.png', pins: [
      { id: 'p1', x: 0.5, y: 0.5, note: 'a.md', icon: '🏰', color: '#ABC', shape: 'diamond', size: 'l', labelMode: 'hover' },
      { id: 'p2', x: 0.5, y: 0.5, note: 'b.md', icon: 'un texte bien trop long', color: 'red', shape: 'étoile', size: 'xl', labelMode: 'parfois' },
    ] }] });
    const [p1, p2] = f.maps[0].pins;
    expect(p1).toMatchObject({ icon: '🏰', color: '#aabbcc', shape: 'diamond', size: 'l', labelMode: 'hover' });
    expect(Object.keys(p2).sort()).toEqual(['id', 'note', 'x', 'y']);
  });
  it('« Auto » retire le champ (undefined)', () => {
    const f: MapsFile = { version: 1, maps: [{ id: 'm', name: 'M', image: 'a.png', pins: [{ id: 'p', x: 0, y: 0, note: 'a.md', color: '#112233' }] }] };
    const g = updatePin(f, 'm', 'p', { color: undefined }, 'T');
    expect('color' in g.maps[0].pins[0]).toBe(false);
  });
  it('couleurs calculées (pas de color-mix)', () => {
    expect(sanitizeHexColor('#FfF')).toBe('#ffffff');
    expect(sanitizeHexColor('rgb(0,0,0)')).toBeUndefined();
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(inkOn('#ffffff')).toBe('#1f1c17');
    expect(inkOn('#2c2a26')).toBe('#ffffff');
    expect(sanitizeIcon('⛰️')).toBe('⛰️');
  });
});

describe('étiquettes sans chevauchement', () => {
  it('garde la plus prioritaire et masque celles qui la chevauchent', () => {
    const shown = placeLabels([
      { id: 'a', x: 0, y: 0, w: 60, h: 15, priority: 1 },
      { id: 'b', x: 30, y: 5, w: 60, h: 15, priority: 5 },
      { id: 'c', x: 200, y: 0, w: 60, h: 15, priority: 1 },
    ]);
    expect([...shown].sort()).toEqual(['b', 'c']);
  });
  it('reste rapide avec 5000 étiquettes', () => {
    const boxes = Array.from({ length: 5000 }, (_, i) => ({ id: String(i), x: (i * 37) % 1900, y: (i * 53) % 1000, w: labelWidth('Lieu ' + i), h: 15, priority: i % 3 }));
    const t = performance.now();
    const shown = placeLabels(boxes);
    expect(performance.now() - t).toBeLessThan(200);
    expect(shown.size).toBeGreaterThan(50);
    expect(shown.size).toBeLessThan(5000);
  });
});
