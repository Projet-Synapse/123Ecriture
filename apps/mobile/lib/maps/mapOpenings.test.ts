import { describe, expect, it } from 'vitest';

import { doorSwingPath, nearestEdge, normalizeOpening, openingGeom, remapOpeningsOnInsert, remapOpeningsOnRemove, snapMove, type MapOpening } from './mapPlan';
import { addOpening, normalizeMapsFile, removeShapeWithOpenings, serializeMapsFile, type MapsFile } from './mapsFile';

const sq: [number, number][] = [[0, 0], [200, 0], [200, 100], [0, 100]];
const op = (o: Partial<MapOpening>): MapOpening => ({ id: 'o', room: 'r', edge: 0, t: 0.5, width: 80, type: 'door', ...o });

describe('ouvertures et portes', () => {
  it('rattachement au mur : côté le plus proche, position le long du mur', () => {
    const e = nearestEdge([150, 4], [{ id: 'r', points: sq }], 20);
    expect(e).toMatchObject({ room: 'r', edge: 0, dist: 4 });
    expect(e!.t).toBeCloseTo(0.75);
    expect(nearestEdge([100, 50], [{ id: 'r', points: sq }], 20)).toBeNull();
    expect(nearestEdge([197, 60], [{ id: 'r', points: sq }], 20)).toMatchObject({ edge: 1 });
  });

  it('géométrie : largeur et centre gardés sur le côté', () => {
    const g = openingGeom(sq, op({ t: 0.5 }))!;
    expect(g.a).toEqual([60, 0]);
    expect(g.b).toEqual([140, 0]);
    expect(g.n).toEqual([-0, 1]);
    // trop près du coin : glissée pour tenir sur le mur
    expect(openingGeom(sq, op({ t: 0 }))!.a).toEqual([0, 0]);
    // plus large que le mur : réduite
    expect(openingGeom(sq, op({ edge: 1, width: 500 }))!.width).toBe(100);
    expect(openingGeom(sq, op({ edge: 9 }))).toBeNull();
  });

  it('la porte suit le mur quand la pièce bouge', () => {
    const moved = snapMove(sq, 300, 50, [], 10, 0);
    const g = openingGeom(moved, op({ t: 0.5 }))!;
    expect(g.c).toEqual([400, 50]);
  });

  it('battant : arc d’un quart de cercle du rayon de la porte, sens inversable', () => {
    const g = openingGeom(sq, op({}))!;
    expect(doorSwingPath(g)).toBe('M60.0 0.0L60.0 80.0A80.0 80.0 0 0 0 140.0 0.0');
    expect(doorSwingPath(g, true)).toContain('L60.0 -80.0');
    expect(doorSwingPath(g, false, 'right')).toMatch(/^M140.0 0.0L140.0 80.0/);
  });

  it('sommet ajouté ou retiré : les ouvertures restent sur leur morceau de mur', () => {
    const ops = [op({ id: 'a', edge: 0, t: 0.2 }), op({ id: 'b', edge: 0, t: 0.8 }), op({ id: 'c', edge: 2 }), op({ id: 'z', room: 'autre', edge: 2 })];
    const ins = remapOpeningsOnInsert(ops, 'r', 1, 4);
    expect(ins.map((o) => [o.id, o.edge, +o.t.toFixed(2)])).toEqual([['a', 0, 0.4], ['b', 1, 0.6], ['c', 3, 0.5], ['z', 2, 0.5]]);
    const rem = remapOpeningsOnRemove([op({ id: 'a', edge: 1, t: 0.5 }), op({ id: 'b', edge: 2, t: 0.5 }), op({ id: 'c', edge: 3 })], 'r', 2, 4);
    expect(rem.map((o) => [o.id, o.edge, o.t])).toEqual([['a', 1, 0.25], ['b', 1, 0.75], ['c', 2, 0.5]]);
  });

  it('maps.json : ouvertures facultatives ; supprimer la pièce retire ses ouvertures', () => {
    expect(normalizeOpening({ id: 'o', room: 'r', edge: 1.5, t: 0.5, width: 80 })).toBeNull();
    expect(normalizeOpening({ id: 'o', room: 'r', edge: 1, t: 3, width: 80, type: '?', flip: 'x' })).toEqual({ id: 'o', room: 'r', edge: 1, t: 1, width: 80, type: 'door' });
    const T = '2026-12-14T10:00:00.000Z';
    const f: MapsFile = { version: 1, maps: [{ id: 'm', name: 'M', image: 'plan:m', plan: { width: 1000, height: 1000 }, pins: [], rooms: [{ id: 'r', points: [[0, 0], [0.2, 0], [0.2, 0.1]] }] }] };
    const g = addOpening(f, 'm', op({}), T);
    expect(normalizeMapsFile(JSON.parse(serializeMapsFile(g)))).toEqual(g);
    const h = removeShapeWithOpenings(g, 'm', 'r', T);
    expect(h.maps[0].rooms).toEqual([]);
    expect(h.maps[0].openings).toEqual([]);
  });
});
