import { describe, expect, it } from 'vitest';

import { gridLines, isPlanImage, normalizePlan, planImageOf, snapRelative, snapToGrid } from './mapPlan';
import { addMap, addPlanMap, EMPTY_MAPS, mergeMapsWithoutBase, parseMapsText, serializeMapsFile, updateMap } from './mapsFile';

const T = '2026-12-14T10:00:00.000Z';

describe('plan vierge', () => {
  it('normalise : taille bornée, champs invalides retirés, clés inconnues gardées', () => {
    expect(normalizePlan(null)).toBeNull();
    expect(normalizePlan({ width: 1200, height: 800, grid: 50, showGrid: false, snap: true, background: '#ABCDEF', futur: 1 })).toEqual({ width: 1200, height: 800, grid: 50, showGrid: false, snap: true, background: '#abcdef', futur: 1 });
    expect(normalizePlan({ width: 'x', height: 1e9, grid: 0, showGrid: 'oui', background: 'rouge' })).toEqual({ width: 1000, height: 1000 });
  });

  it('aimantation à la grille', () => {
    expect(snapToGrid([37, 62], 25)).toEqual([25, 50]);
    expect(snapToGrid([38, 63], 25)).toEqual([50, 75]);
    const plan = { width: 1000, height: 500, grid: 50 };
    const [x, y] = snapRelative(plan, 0.123, 0.61);
    expect(x * 1000).toBeCloseTo(100);
    expect(y * 500).toBeCloseTo(300);
    expect(snapRelative({ ...plan, snap: false }, 0.123, 0.61)).toEqual(snapRelative(plan, 0.123, 0.61)); // ancien « snap: false » ignoré
    expect(snapRelative(null, 0.3, 0.4)).toEqual([0.3, 0.4]);
    // jamais hors du plan
    expect(snapRelative(plan, 1.2, -0.3)).toEqual([1, 0]);
  });

  it('grille : la grille fine s’efface quand elle devient trop serrée', () => {
    const plan = { width: 1000, height: 1000, grid: 25 };
    expect(gridLines(plan, 1)).toEqual({ step: 25, major: 100 });
    expect(gridLines(plan, 0.1)).toEqual({ step: 100, major: 400 });
    expect(gridLines(plan, 0.001)).toBeNull();
  });

  it('maps.json : plan = carte ordinaire avec champ facultatif, image « plan:<id> »', () => {
    const f = addPlanMap(EMPTY_MAPS, { id: 'm1', name: ' Maison ', width: 1000, height: 1000 }, T);
    const m = f.maps[0];
    expect(m.image).toBe(planImageOf('m1'));
    expect(isPlanImage(m.image)).toBe(true);
    expect(m.plan).toEqual({ width: 1000, height: 1000 });
    expect(m.name).toBe('Maison');
    const back = parseMapsText(serializeMapsFile(f)).file;
    expect(back).toEqual(f);
    // Les cartes sur image n'ont pas de champ plan
    const g = addMap(f, { id: 'm2', name: 'Monde', image: 'monde.png' }, T);
    expect('plan' in g.maps[1]).toBe(false);
    // Un plan invalide est retiré, la carte reste
    const bad = parseMapsText(JSON.stringify({ version: 1, maps: [{ id: 'x', image: 'plan:x', plan: 3, pins: [] }] })).file;
    expect(bad.maps).toHaveLength(1);
    expect('plan' in bad.maps[0]).toBe(false);
    // Réglages du plan (grille, aimant) fusionnés
    const u = updateMap(f, 'm1', { plan: { ...m.plan!, showGrid: false } }, T);
    expect(u.maps[0].plan).toEqual({ width: 1000, height: 1000, showGrid: false });
  });

  it('synchro sans base : le plan voyage avec la carte', () => {
    const f = serializeMapsFile(addPlanMap(EMPTY_MAPS, { id: 'm1', name: 'Maison', width: 1000, height: 1000 }, T));
    const merged = mergeMapsWithoutBase(serializeMapsFile(EMPTY_MAPS), f, 'local');
    expect(parseMapsText(merged).file.maps[0].plan).toEqual({ width: 1000, height: 1000 });
  });
});
