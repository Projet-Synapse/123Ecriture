import { describe, expect, it } from 'vitest';

import { lassoPolygon, polyArea, simplifyRDP } from './mapPlan';

describe('lasso', () => {
  it('RDP : une ligne droite bruitée devient deux points ; les coins restent', () => {
    const line: [number, number][] = [];
    for (let i = 0; i <= 100; i++) line.push([i, (i % 2) * 0.3]);
    expect(simplifyRDP(line, 1)).toEqual([[0, 0], [100, 0]]);
    const corner: [number, number][] = [[0, 0], [50, 0.2], [100, 0], [100, 50], [100.2, 100]];
    expect(simplifyRDP(corner, 1)).toEqual([[0, 0], [100, 0], [100.2, 100]]);
  });

  it('tracé à main levée → polygone fermé simplifié', () => {
    const raw: [number, number][] = [];
    for (let k = 0; k <= 200; k++) {
      const a = (k / 200) * Math.PI * 2;
      raw.push([500 + Math.cos(a) * 100, 500 + Math.sin(a) * 100]);
    }
    const poly = lassoPolygon(raw, 3, 100)!;
    expect(poly.length).toBeGreaterThan(8);
    expect(poly.length).toBeLessThan(30);
    expect(polyArea(poly)).toBeGreaterThan(Math.PI * 100 * 100 * 0.95);
    // boucle fermée : pas de doublon du premier point à la fin
    expect(Math.hypot(poly[0][0] - poly[poly.length - 1][0], poly[0][1] - poly[poly.length - 1][1])).toBeGreaterThan(6);
  });

  it('geste trop petit ou plat : aucune zone', () => {
    expect(lassoPolygon([[0, 0], [1, 1]], 1, 10)).toBeNull();
    expect(lassoPolygon([[0, 0], [50, 0.1], [100, 0], [50, 0.2]], 1, 10)).toBeNull();
  });
});
